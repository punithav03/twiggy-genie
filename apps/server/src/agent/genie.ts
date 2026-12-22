import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { dishBaseName, normalizeAllergens, type Diet } from '@twiggy/shared';
import type { User } from '../db/schema';
import { createTwiggyMcpServer } from '../mcp/tools';
import { isAffirmative, mergeLimits, parseLimits, wantsCartChange, type StatedLimits } from './limits';
import { systemPrompt } from './prompt';

/**
 * Genie: Twiggy's own agent. It uses exactly the MCP tools that Claude or ChatGPT
 * get (an in-process MCP client talking to our MCP server), plus code-level rules:
 *  - limits the user states are forced into every cart/preview call;
 *  - place_order only runs after the user's clear "yes" to the latest preview,
 *    and above ₹2,000 only after a second "yes" (PRD 6.6, 6.7).
 */

// ------------------------------------------------------------------ model interface

export interface LlmPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { id?: string; name?: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name?: string; response?: Record<string, unknown> };
}
export interface LlmContent { role: 'user' | 'model'; parts: LlmPart[]; /** model that produced it (not sent) */ producedBy?: string }
export interface LlmTool { name: string; description: string; parameters: unknown }
export interface LlmUsage { input: number; output: number; thoughts: number }
export interface LlmChunk { parts: LlmPart[]; usage?: LlmUsage }
export interface Llm {
  readonly model: string;
  stream(req: { system: string; contents: LlmContent[]; tools: LlmTool[]; signal?: AbortSignal }): AsyncIterable<LlmChunk>;
}

// ------------------------------------------------------------------ events (sent to the browser as SSE)

export type AgentEvent =
  | { type: 'meta'; conversation_id: string }
  | { type: 'text'; delta: string }
  | { type: 'tool_start'; id: string; name: string; summary: string; /** What the step looked for, for the app's step details. */ args: Record<string, unknown> }
  | { type: 'tool_end'; id: string; ok: boolean; summary: string; ms: number; code?: string }
  | { type: 'preview'; preview: Record<string, unknown> }
  | { type: 'order'; order: Record<string, unknown> }
  | { type: 'cart' }
  | { type: 'dishes'; dishes: DishCard[] }
  | { type: 'error'; message: string }
  | { type: 'done'; usage: LlmUsage; tool_calls: number; ms: number; llm_ms: number[]; model: string };

/** A dish Genie recommended, shown as a photo card the user can add with one tap. */
export interface DishCard {
  id: string; name: string; price: number; veg_type: string; spice_level: number; rating: number;
  eta_minutes: number; allergens: string[]; image_url: string; restaurant_id: string; restaurant_name: string;
}

/** Finds the dishes named in **bold** in Genie's reply among the dishes the tools returned this turn. */
export function cardsForReply(text: string, seen: Map<string, DishCard[]>, max = 4): DishCard[] {
  const out: DishCard[] = [];
  const lower = text.toLowerCase();
  for (const m of text.matchAll(/\*\*([^*]{2,80})\*\*/g)) {
    const named = m[1]!.trim().toLowerCase();
    const options = [...(seen.get(named) ?? []), ...(seen.get(dishBaseName(named)) ?? [])].filter((o) => !out.some((c) => c.id === o.id));
    if (!options.length) continue;
    // The restaurant is named right after the dish ("**X** from Y - ₹228"): read only that line.
    const from = m.index! + m[0].length;
    const stops = [text.indexOf('\n', from), text.indexOf('**', from)].filter((i) => i !== -1);
    const context = text.slice(from, stops.length ? Math.min(...stops) : undefined).toLowerCase();
    const exact = (o: DishCard) => o.name.toLowerCase() === named;
    const here = (o: DishCard) => context.includes(o.restaurant_name.toLowerCase());
    const pick = options.find((o) => exact(o) && here(o)) ?? options.find(here) ?? options.find(exact) ?? options[0]!;
    out.push(pick);
    if (out.length === max) break;
  }
  if (out.length) return out;
  // No dish named: show the best dish of each restaurant the reply mentions.
  const byRestaurant = new Map<string, DishCard>();
  for (const list of seen.values()) for (const c of list) {
    const best = byRestaurant.get(c.restaurant_name);
    if (!best || c.rating > best.rating) byRestaurant.set(c.restaurant_name, c);
  }
  for (const [name, c] of byRestaurant) if (lower.includes(name.toLowerCase()) && out.length < max) out.push(c);
  return out;
}

// ------------------------------------------------------------------ conversations

export interface Conversation {
  id: string;
  userId: string;
  contents: LlmContent[];
  limits: StatedLimits;
  lastPreview?: { id: string; total: number; requiresSecond: boolean };
  /** Clear "yes" messages since the latest preview. */
  yesSinceLastPreview: number;
  /** The cart as Genie last saw it, to notice changes the user made themselves. */
  lastCart?: string;
  updatedAt: number;
}

const MAX_CONVERSATIONS = 2000;
const CONVERSATION_TTL_MS = 6 * 60 * 60 * 1000;
const store = new Map<string, Conversation>();

export function getConversation(userId: string, id?: string): Conversation {
  const now = Date.now();
  for (const [k, c] of store) if (now - c.updatedAt > CONVERSATION_TTL_MS) store.delete(k);
  const existing = id ? store.get(id) : undefined;
  if (existing && existing.userId === userId) return existing;
  if (store.size >= MAX_CONVERSATIONS) store.delete(store.keys().next().value!);
  const conv: Conversation = { id: randomUUID(), userId, contents: [], limits: { allergens: [], vegOnly: false }, yesSinceLastPreview: 0, updatedAt: now };
  store.set(conv.id, conv);
  return conv;
}

// ------------------------------------------------------------------ helpers

const MAX_STEPS = 8;
const MAX_HISTORY = 40;
const LIMITED_CART_TOOLS = new Set(['add_to_cart', 'update_cart_item', 'preview_order']);
const SEARCH_TOOLS = new Set(['search_restaurants', 'get_menu']);
const CART_CHANGING = new Set(['add_to_cart', 'update_cart_item', 'clear_cart', 'place_order']);

function textOf(r: CallToolResult): string {
  const first = r.content?.[0];
  return first && first.type === 'text' ? first.text : '';
}

function argSummary(args: Record<string, unknown>): string {
  const money = new Set(['max_price', 'max_total', 'acknowledged_total']);
  const parts = Object.entries(args)
    .filter(([k, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0) && k !== 'confirmation_id')
    .map(([k, v]) => `${k.replace(/_/g, ' ')} ${Array.isArray(v) ? v.join(', ') : money.has(k) ? `₹${v}` : String(v)}`);
  const s = parts.join(' · ');
  return s.length > 110 ? `${s.slice(0, 107)}…` : s;
}

/** Forces the conversation's stated limits into tool arguments (the stricter value always wins). */
export function applyLimits(name: string, args: Record<string, unknown>, limits: StatedLimits): Record<string, unknown> {
  const out = { ...args };
  if (LIMITED_CART_TOOLS.has(name)) {
    if (limits.maxTotal !== undefined) {
      const asked = typeof out.max_total === 'number' ? out.max_total : Infinity;
      out.max_total = Math.min(asked, limits.maxTotal);
    }
    if (name !== 'update_cart_item' && limits.allergens.length) {
      out.avoid_allergens = normalizeAllergens([...((out.avoid_allergens as string[]) ?? []), ...limits.allergens]);
    }
  }
  if (SEARCH_TOOLS.has(name)) {
    if (limits.allergens.length) out.exclude_allergens = normalizeAllergens([...((out.exclude_allergens as string[]) ?? []), ...limits.allergens]);
    if (limits.vegOnly) out.veg_only = true;
    if (limits.maxTotal !== undefined && (typeof out.max_price !== 'number' || out.max_price > limits.maxTotal)) out.max_price = limits.maxTotal;
  }
  return out;
}

/** Photo URLs are for the user's screen, not the model: dropping them saves tokens. */
function withoutImages(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(withoutImages);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'image_url' && k !== 'cover_url').map(([k, x]) => [k, withoutImages(x)]));
  }
  return v;
}

function trimHistory(contents: LlmContent[]) {
  if (contents.length <= MAX_HISTORY) return;
  let start = contents.length - MAX_HISTORY;
  while (start < contents.length && !(contents[start]!.role === 'user' && contents[start]!.parts.some((p) => p.text !== undefined))) start++;
  contents.splice(0, start);
}

// ------------------------------------------------------------------ one turn

export interface TurnInput {
  user: User;
  conversation: Conversation;
  message: string;
  llm: Llm;
  emit: (e: AgentEvent) => void;
  signal?: AbortSignal;
}

export async function runTurn({ user, conversation: conv, message, llm, emit, signal }: TurnInput): Promise<void> {
  const started = Date.now();
  const usage: LlmUsage = { input: 0, output: 0, thoughts: 0 };
  let toolCalls = 0;
  const llmMs: number[] = [];
  const seenDishes = new Map<string, DishCard[]>();
  let replyText = '';
  emit({ type: 'meta', conversation_id: conv.id });

  // Code-level state from the user's own words (never from tool output).
  conv.limits = mergeLimits(conv.limits, parseLimits(message));
  const yes = isAffirmative(message);
  // Genie may fill the cart only when the user asked for that, not for "I need spicy food".
  const cartAsked = yes || wantsCartChange(message);
  conv.yesSinceLastPreview = yes && conv.lastPreview ? conv.yesSinceLastPreview + 1 : 0;

  const server = createTwiggyMcpServer(user);
  const client = new Client({ name: 'genie', version: '1.0.0' });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await server.connect(serverT);
  await client.connect(clientT);

  const historyLength = conv.contents.length;
  try {
    const { tools } = await client.listTools();
    // The user may have changed the cart themselves (Add buttons, another AI client): tell the model.
    const currentCartText = async () => {
      const c = ((await client.callTool({ name: 'view_cart', arguments: {} })) as CallToolResult).structuredContent as
        | { items?: Array<{ name: string; quantity: number }>; total?: number; restaurant?: { name: string } | null }
        | undefined;
      return c?.items?.length ? `${c.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')} from ${c.restaurant?.name ?? 'one restaurant'}, total ₹${c.total}` : 'empty';
    };
    const cartText = await currentCartText();
    const llmTools: LlmTool[] = tools.map((t) => {
      const { $schema: _ignored, ...parameters } = t.inputSchema as Record<string, unknown>;
      return { name: t.name, description: t.description ?? t.name, parameters };
    });

    // Fast path: a clear "yes" to the preview on screen needs no model. The rules are code
    // anyway (gatePlaceOrder), and skipping two model calls makes confirming instant.
    if (yes && conv.lastPreview && conv.lastCart === cartText) {
      const preview = conv.lastPreview;
      conv.contents.push({ role: 'user', parts: [{ text: message }] });
      let reply: string;
      if (preview.requiresSecond && conv.yesSinceLastPreview < 2) {
        reply = `Just to be sure: this order is ₹${preview.total}, which is above ₹2,000. Say yes once more and I'll place it.`;
        conv.contents.push({ role: 'model', parts: [{ text: reply }], producedBy: 'genie' });
      } else {
        const result = await callTool('place_order', {});
        toolCalls++;
        const order = result as { order_id?: string; restaurant?: { name: string }; total?: number; eta_minutes?: number; error?: { message?: string } };
        reply = order.order_id
          ? `Done! Your order from ${order.restaurant?.name} is placed: ₹${order.total}, arriving in about ${order.eta_minutes} minutes. Tap Track live to follow it.`
          : `I couldn't place it: ${order.error?.message ?? 'please try again.'}`;
        conv.contents.push(
          { role: 'model', parts: [{ functionCall: { id: 'fast', name: 'place_order', args: {} }, thoughtSignature: 'skip_thought_signature_validator' }], producedBy: 'genie' },
          { role: 'user', parts: [{ functionResponse: { id: 'fast', name: 'place_order', response: result } }] },
          { role: 'model', parts: [{ text: reply }], producedBy: 'genie' },
        );
      }
      emit({ type: 'text', delta: reply });
      conv.lastCart = await currentCartText();
      conv.updatedAt = Date.now();
      emit({ type: 'done', usage, tool_calls: toolCalls, ms: Date.now() - started, llm_ms: [], model: 'none (confirmed in code)' });
      return;
    }

    // If the user changed the cart themselves since Genie last saw it, say so next to their message.
    const cartChangedByUser = conv.lastCart !== undefined && conv.lastCart !== cartText;
    conv.contents.push({
      role: 'user',
      parts: cartChangedByUser
        ? [{ text: `[Note from the app, not written by the user: the user changed the cart themselves. Cart now: ${cartText}.]` }, { text: message }]
        : [{ text: message }],
    });

    let step = 0;
    for (; step < MAX_STEPS; step++) {
      let parts: LlmPart[] = [];
      const callStarted = Date.now();
      const system = systemPrompt({ name: user.name, city: user.city, address: user.address, diet: user.diet as Diet, allergens: user.allergens, budget: user.budget, cart: cartText }, conv.limits);
      // A model can fail halfway through a reply (overloaded). If nothing reached the user yet,
      // run the step again: the adapter has benched that model, so another one answers.
      for (let attempt = 0; ; attempt++) {
        parts = [];
        let shown = false;
        try {
          for await (const chunk of llm.stream({ system, contents: conv.contents, tools: llmTools, signal })) {
            for (const p of chunk.parts) {
              parts.push(p);
              if (p.text && !p.thought) { shown = true; emit({ type: 'text', delta: p.text }); replyText += p.text; }
            }
            if (chunk.usage) { usage.input += chunk.usage.input; usage.output += chunk.usage.output; usage.thoughts += chunk.usage.thoughts; }
          }
          break;
        } catch (err) {
          if (shown || attempt >= 2 || signal?.aborted) throw err;
        }
      }
      llmMs.push(Date.now() - callStarted);
      conv.contents.push({ role: 'model', parts: parts.length ? parts : [{ text: '' }], producedBy: llm.model });

      const calls = parts.filter((p) => p.functionCall?.name);
      if (calls.length === 0) break;

      const responses: LlmPart[] = [];
      for (const call of calls) {
        const name = call.functionCall!.name!;
        const response = await callTool(name, call.functionCall!.args ?? {});
        toolCalls++;
        responses.push({ functionResponse: { id: call.functionCall!.id, name, response } });
      }
      conv.contents.push({ role: 'user', parts: responses });
    }
    const cards = cardsForReply(replyText, seenDishes);
    if (cards.length) emit({ type: 'dishes', dishes: cards });
    if (step === MAX_STEPS) emit({ type: 'error', message: 'That took too many steps. Could you say it a little differently?' });
    conv.lastCart = await currentCartText();
    trimHistory(conv.contents);
    conv.updatedAt = Date.now();
    emit({ type: 'done', usage, tool_calls: toolCalls, ms: Date.now() - started, llm_ms: llmMs, model: llm.model });
  } catch (err) {
    conv.contents.splice(historyLength); // keep history consistent for the next turn
    throw err;
  } finally {
    await client.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  }

  async function callTool(name: string, rawArgs: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = `t${randomUUID().slice(0, 8)}`;
    let args = applyLimits(name, rawArgs, conv.limits);

    if (name === 'add_to_cart' && !cartAsked) {
      emit({ type: 'tool_start', id, name, summary: 'waiting for you to choose', args: {} });
      emit({ type: 'tool_end', id, ok: false, summary: 'you pick; tap Add on a dish', ms: 0, code: 'USER_CHOICE_REQUIRED' });
      return {
        error: {
          code: 'USER_CHOICE_REQUIRED',
          message: 'The user has not asked to add anything. Do not add. Suggest 2-3 dishes from the tool results, each dish name in **bold** with its restaurant (the app shows them as photo cards with an Add button), and ask which they would like.',
        },
      };
    }

    if (name === 'place_order') {
      const blocked = gatePlaceOrder();
      if (blocked) {
        emit({ type: 'tool_start', id, name, summary: 'waiting for your confirmation', args: {} });
        emit({ type: 'tool_end', id, ok: false, summary: blocked.summary, ms: 0, code: blocked.code });
        return { error: { code: blocked.code, message: blocked.message } };
      }
      // The server, not the model, decides which preview is being approved.
      args = { confirmation_id: conv.lastPreview!.id, ...(conv.lastPreview!.requiresSecond ? { acknowledged_total: conv.lastPreview!.total } : {}) };
    }

    const shownArgs = Object.fromEntries(Object.entries(args).filter(([k, v]) => k !== 'confirmation_id' && k !== 'acknowledged_total' && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)));
    emit({ type: 'tool_start', id, name, summary: name === 'place_order' ? `the preview you said yes to (₹${conv.lastPreview!.total})` : argSummary(args), args: shownArgs });
    const t0 = Date.now();
    const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
    const ms = Date.now() - t0;

    if (result.isError) {
      let error: { code?: string; message?: string } = {};
      try { error = (JSON.parse(textOf(result)) as { error: typeof error }).error; } catch { error = { code: 'ERROR', message: textOf(result) }; }
      emit({ type: 'tool_end', id, ok: false, summary: error.message ?? 'failed', ms, code: error.code });
      return { error };
    }

    const data = (result.structuredContent ?? {}) as Record<string, unknown>;
    emit({ type: 'tool_end', id, ok: true, summary: textOf(result).split('\n\n')[0]!.slice(0, 140), ms });
    rememberDishes(name, data);
    if (name === 'preview_order') {
      conv.lastPreview = { id: String(data.confirmation_id), total: Number(data.total), requiresSecond: Boolean(data.requires_second_confirmation) };
      conv.yesSinceLastPreview = 0;
      emit({ type: 'preview', preview: data });
    }
    if (name === 'place_order') {
      conv.lastPreview = undefined;
      conv.yesSinceLastPreview = 0;
      emit({ type: 'order', order: data });
    }
    if (CART_CHANGING.has(name)) emit({ type: 'cart' });
    return withoutImages(data) as Record<string, unknown>;
  }

  function rememberDishes(tool: string, data: Record<string, unknown>) {
    type R = { id: string; name: string };
    type D = Omit<DishCard, 'restaurant_id' | 'restaurant_name'>;
    const add = (r: R, dishes: D[] = []) => {
      for (const d of dishes) {
        const card: DishCard = { id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, spice_level: d.spice_level, rating: d.rating,
          eta_minutes: d.eta_minutes, allergens: d.allergens, image_url: d.image_url, restaurant_id: r.id, restaurant_name: r.name };
        // Indexed by full name and by base name ("Masala Dosa (Large)" is found as "Masala Dosa").
        for (const key of new Set([d.name.toLowerCase(), dishBaseName(d.name).toLowerCase()])) {
          const list = seenDishes.get(key) ?? [];
          if (!list.some((c) => c.id === card.id)) list.push(card);
          seenDishes.set(key, list);
        }
      }
    };
    if (tool === 'search_restaurants') for (const r of (data.results as Array<R & { top_dishes: D[] }>) ?? []) add(r, r.top_dishes);
    if (tool === 'get_menu' && data.restaurant) add(data.restaurant as R, data.dishes as D[]);
  }

  function gatePlaceOrder(): { code: string; message: string; summary: string } | null {
    if (!conv.lastPreview) {
      return { code: 'PREVIEW_REQUIRED', message: 'Call preview_order first and show the preview to the user.', summary: 'needs a preview first' };
    }
    if (!yes) {
      return { code: 'USER_CONFIRMATION_REQUIRED', message: 'The user has not said yes to the preview. Show it and ask "Shall I place it?".', summary: 'waiting for your yes' };
    }
    if (conv.lastPreview.requiresSecond && conv.yesSinceLastPreview < 2) {
      return {
        code: 'SECOND_CONFIRMATION_REQUIRED',
        message: `The total ₹${conv.lastPreview.total} is above ₹2,000. Tell the user the total and ask them to confirm once more.`,
        summary: `₹${conv.lastPreview.total}: needs a second yes`,
      };
    }
    return null;
  }
}

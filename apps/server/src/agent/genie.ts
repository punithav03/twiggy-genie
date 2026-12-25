import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { dishBaseName, normalizeAllergens, type Diet } from '@twiggy/shared';
import type { User } from '../db/schema';
import { listOrders } from '../commerce/orders';
import { editDistance } from '../commerce/query';
import { shopperFromUser } from '../commerce/shopper';
import { cityWeather } from '../commerce/weather';
import { createTwiggyMcpServer } from '../mcp/tools';
import { isAffirmative, isHinglish, mergeLimits, parseLimits, pickFromShown, requestedQuantity, smallTalk, uncheckedAllergies, uncheckedAllergyWarning, wantsCartChange, type SmallTalk, type StatedLimits } from './limits';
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
  /** forceTool: the model must call a tool (not answer from memory) in this step. */
  stream(req: { system: string; contents: LlmContent[]; tools: LlmTool[]; signal?: AbortSignal; forceTool?: boolean }): AsyncIterable<LlmChunk>;
}

// ------------------------------------------------------------------ events (sent to the browser as SSE)

export type AgentEvent =
  | { type: 'meta'; conversation_id: string }
  | { type: 'text'; delta: string }
  | { type: 'tool_start'; id: string; name: string; summary: string; /** What the step looked for, for the app's step details. */ args: Record<string, unknown> }
  | { type: 'tool_end'; id: string; ok: boolean; summary: string; ms: number; code?: string; found?: FoundDish[]; found_total?: number }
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
    // Tolerate a small spelling slip by the model ("Gulub Jamun" for "Gulab Jamun").
    const key = seen.has(named) || seen.has(dishBaseName(named)) ? named : [...seen.keys()].find((k) => k.length >= 6 && editDistance(k, named) <= 2) ?? named;
    const options = [...(seen.get(key) ?? []), ...(seen.get(dishBaseName(key)) ?? [])].filter((o) => !out.some((c) => c.id === o.id));
    if (!options.length) continue;
    // The restaurant is named right after the dish ("**X** from Y - ₹228"): read only that line.
    const from = m.index! + m[0].length;
    const stops = [text.indexOf('\n', from), text.indexOf('**', from)].filter((i) => i !== -1);
    const context = text.slice(from, stops.length ? Math.min(...stops) : undefined).toLowerCase();
    const exact = (o: DishCard) => o.name.toLowerCase() === key;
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

/** A few of the dishes a search or menu call returned, so the trace can show what was found. */
export interface FoundDish { name: string; restaurant: string; price: number; image_url: string }

export function foundDishes(tool: string, data: Record<string, unknown>): { found: FoundDish[]; total: number } | null {
  type D = { name: string; price: number; image_url: string };
  type R = { name: string; top_dishes?: D[] };
  if (tool === 'search_restaurants') {
    const results = (data.results as R[] | undefined) ?? [];
    const list = results.length ? results : ((data.closest as { results?: R[] } | undefined)?.results ?? []);
    const found = list.flatMap((r) => (r.top_dishes?.[0] ? [{ name: r.top_dishes[0].name, restaurant: r.name, price: r.top_dishes[0].price, image_url: r.top_dishes[0].image_url }] : [])).slice(0, 4);
    return { found, total: Number(data.total_matches ?? list.length) };
  }
  if (tool === 'get_menu') {
    const dishes = (data.dishes as D[] | undefined) ?? [];
    const restaurant = (data.restaurant as { name?: string } | undefined)?.name ?? '';
    return { found: dishes.slice(0, 4).map((d) => ({ name: d.name, restaurant, price: d.price, image_url: d.image_url })), total: dishes.length };
  }
  return null;
}

export interface Conversation {
  id: string;
  userId: string;
  contents: LlmContent[];
  limits: StatedLimits;
  /** turn: the user-message number in which this preview was made. A yes only counts in a LATER turn. */
  lastPreview?: { id: string; total: number; requiresSecond: boolean; turn: number };
  /** The turn in which the user asked to cancel an order: a yes right after it confirms that, nothing else. */
  cancelAskedTurn?: number;
  /** A turn is running for this conversation (one at a time). */
  busy?: boolean;
  /** Clear "yes" messages since the latest preview. */
  yesSinceLastPreview: number;
  /** The cart as Genie last saw it, to notice changes the user made themselves. */
  lastCart?: string;
  /** Allergies the user named that the data can't check (warned once each). */
  unchecked: string[];
  /** The dish cards shown with Genie's last reply, so "the first one" can be added instantly. */
  lastCards?: DishCard[];
  /** A quantity the user asked for that isn't in the cart yet ("10 paneer biryanis"), kept for a substitute. */
  wantedQuantity?: { quantity: number; turn: number };
  /** User messages so far. */
  turns: number;
  /** Every dish and restaurant name that came from Twiggy's tools in this conversation (lowercase). */
  known: Set<string>;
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
  const conv: Conversation = { id: randomUUID(), userId, contents: [], limits: { allergens: [], vegOnly: false }, unchecked: [], yesSinceLastPreview: 0, known: new Set(), turns: 0, updatedAt: now };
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

/** Fields worth keeping from old tool results: enough to answer "add the paneer one", far fewer tokens. */
const KEEP_FIELDS = new Set(['closest', 'word', 'id', 'name', 'price', 'total', 'status', 'order_id', 'restaurant', 'results', 'top_dishes', 'dishes', 'items', 'quantity', 'error', 'code', 'message', 'eta_minutes', 'is_open', 'veg_type', 'confirmation_id']);
export function compactResult(v: unknown, depth = 0): unknown {
  if (Array.isArray(v)) return v.slice(0, depth === 0 ? 8 : 5).map((x) => compactResult(x, depth + 1));
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k]) => KEEP_FIELDS.has(k)).map(([k, x]) => [k, compactResult(x, depth + 1)]));
  }
  return v;
}
/** Tool results older than the last few messages are shrunk: each turn sends less, so the model answers sooner. */
const FULL_RECENT = 6;

function trimHistory(contents: LlmContent[]) {
  for (let i = 0; i < contents.length - FULL_RECENT; i++) {
    const c = contents[i]!;
    if (c.role !== 'user' || !c.parts.some((p) => p.functionResponse)) continue;
    contents[i] = { ...c, parts: c.parts.map((p) => (p.functionResponse ? { ...p, functionResponse: { ...p.functionResponse, response: compactResult(p.functionResponse.response) as Record<string, unknown> } } : p)) };
  }
  if (contents.length <= MAX_HISTORY) return;
  let start = contents.length - MAX_HISTORY;
  // Start on a plain user message: never on a tool result whose call was cut off (the model API rejects that).
  while (start < contents.length && !(contents[start]!.role === 'user' && contents[start]!.parts.some((p) => p.text !== undefined) && !contents[start]!.parts.some((p) => p.functionResponse))) start++;
  if (start >= contents.length) return;
  contents.splice(0, start);
}

/**
 * "Your usual" (G2): the dish this user has ordered most often (ties: most recent), from past
 * orders that weren't cancelled. Safety is still checked by the tools when it is added.
 */
export async function usualDish(user: User): Promise<{ dish_id: string; name: string; restaurant_id: string; restaurant: string; times: number } | null> {
  const past = (await listOrders(shopperFromUser(user))).filter((o) => o.status !== 'CANCELLED');
  const counts = new Map<string, { n: number; name: string; restaurant: string; restaurantId: string; dishId: string }>();
  for (const o of past) for (const i of o.items) {
    const c = counts.get(i.dish_id) ?? { n: 0, name: i.name, restaurant: o.restaurant.name, restaurantId: o.restaurant.id, dishId: i.dish_id };
    c.n += i.quantity;
    counts.set(i.dish_id, c);
  }
  const best = [...counts.values()].sort((a, b) => b.n - a.n)[0];
  return best ? { dish_id: best.dishId, name: best.name, restaurant_id: best.restaurantId, restaurant: best.restaurant, times: best.n } : null;
}

/** The usual, as a line for Genie's instructions. */
export async function usualOrder(user: User): Promise<string> {
  const u = await usualDish(user);
  return u ? `${u.name} (dish ${u.dish_id}) from ${u.restaurant} (restaurant ${u.restaurant_id}), ordered ${u.times} time${u.times > 1 ? 's' : ''}` : 'none yet';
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

/** Collects every dish, restaurant and cuisine name in a tool result (lowercase). */
export function collectNames(v: unknown, into: Set<string>, depth = 0): void {
  if (depth > 6 || !v || typeof v !== 'object') return;
  if (Array.isArray(v)) { for (const x of v) collectNames(x, into, depth + 1); return; }
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if ((k === 'name' || k === 'cuisine') && typeof x === 'string') {
      into.add(x.toLowerCase());
      into.add(dishBaseName(x).toLowerCase());
    } else if (typeof x === 'object') collectNames(x, into, depth + 1);
  }
}

/**
 * Bold names in a reply that never came from Twiggy's tools in this conversation: dishes or
 * restaurants the model knows from elsewhere ("Chicken Chettinad", a real city restaurant).
 */
export function unknownNames(text: string, known: Set<string>, userSaid = ''): string[] {
  const said = userSaid.toLowerCase();
  const out: string[] = [];
  for (const m of text.matchAll(/\*\*([^*\n]{2,70})\*\*/g)) {
    const name = m[1]!.replace(/^\d+\s*[×x]\s*/i, '').replace(/\s*[(\[]?\s*₹\s?[\d,]+\s*[)\]]?/g, ' ').replace(/[:!?.,]+$/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!/[a-z]/.test(name) || said.includes(name)) continue; // the user's own words may be repeated
    // Bold that is not a name at all: a total, a status or a label, and nothing else.
    if (!name || /^(?:total|grand total|order|your order|order placed|placed|note|please note|delivered|out for delivery|on the way|preview|order preview|cart|your cart|eta|price|budget|important|warning|sorry|yes|no|done|confirmed|cancelled|accepted|being prepared|veg|non[- ]veg|jain|vegetarian|spicy|mild|\d+ (?:min|mins|minutes|rupees))$/.test(name) || /^[\d\s,.]+$/.test(name)) continue;
    const base = dishBaseName(name).toLowerCase();
    const ok = known.has(name) || known.has(base) || [...known].some((k) => k.length >= 5 && (k.includes(base) || base.includes(k)));
    if (!ok) out.push(m[1]!.trim());
  }
  return [...new Set(out)];
}

/** A reply built only from dishes the tools returned this turn: the last resort against invented names. */
export function groundedFallback(seen: Map<string, DishCard[]>, hinglish: boolean): string {
  const unique = new Map<string, DishCard>();
  for (const list of seen.values()) for (const c of list) if (!unique.has(c.id)) unique.set(c.id, c);
  const top = [...unique.values()].sort((a, b) => b.rating - a.rating).slice(0, 3);
  if (!top.length) {
    return hinglish
      ? 'Yeh abhi Twiggy par nahi mila. Koi aur dish, cuisine ya budget bataiye, main phir se dhoondhta hoon.'
      : "I couldn't find that on Twiggy right now. Tell me another dish, a cuisine or a budget and I'll look again.";
  }
  const list = top.map((c) => `**${c.name}** from ${c.restaurant_name} (₹${c.price})`).join(', ');
  return hinglish
    ? `Bilkul wahi nahi mila. Yeh mil gaye: ${list}. Inme se koi chahiye?`
    : `I couldn't find exactly that. Here's what I found: ${list}. Would you like one of these?`;
}

/** Instant replies for greetings, thanks, help and goodbye: personal, short, in the user's language. */
export function smallTalkReply(kind: SmallTalk, user: User, usual: string, hinglish: boolean): string {
  const first = user.name.split(' ')[0] ?? user.name;
  const usualName = /^(.+?) \(dish /.exec(usual)?.[1];
  switch (kind) {
    case 'greet':
      return hinglish
        ? `Namaste ${first}! Aaj kya khane ka mann hai? Bataiye kya chahiye, budget ya kitni jaldi, jaise "kuch spicy 300 ke andar".${usualName ? ` Ya "my usual" boliye: ${usualName}.` : ''}`
        : `Hi ${first}! What are you in the mood for? Tell me a craving, a budget or how soon, like "something spicy under ₹300".${usualName ? ` Or say "my usual" for ${usualName}.` : ''}`;
    case 'thanks':
      return hinglish ? 'Koi baat nahi! Khane ka mazaa lijiye.' : "You're welcome! Enjoy your meal.";
    case 'bye':
      return hinglish ? `Bye ${first}! Bhookh lage toh wapas aaiye.` : `Bye ${first}! Come back when you're hungry.`;
    case 'help':
      return `I'm Genie. I find dishes that fit your diet and allergies, fill your cart when you choose, and place the order only after you say yes. Try "something spicy under ₹300", "my usual" or "where is my order?".`;
  }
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
  conv.turns++;
  const asked = requestedQuantity(message);
  if (asked) conv.wantedQuantity = { quantity: asked, turn: conv.turns };
  // Kept for the reply that offers a substitute and the pick after it, not for later requests.
  if (conv.wantedQuantity && conv.turns - conv.wantedQuantity.turn > 2) conv.wantedQuantity = undefined;
  // Allergies the menus don't record: warn plainly, in code, once each (never silently ignore them).
  const newUnchecked = uncheckedAllergies(message).filter((a) => !conv.unchecked.includes(a));
  if (newUnchecked.length) {
    conv.unchecked.push(...newUnchecked);
    emit({ type: 'text', delta: uncheckedAllergyWarning(newUnchecked) });
  }
  const yes = isAffirmative(message);
  // Genie may fill the cart only when the user asked for that, not for "I need spicy food".
  let cartAsked = yes || wantsCartChange(message);
  conv.yesSinceLastPreview = yes && conv.lastPreview ? conv.yesSinceLastPreview + 1 : 0;
  // The yes answers the preview only if every message since the preview has been a yes. A yes
  // to a later question ("Shall I replace the cart?", "Want me to add it?") is not a yes to the order.
  const yesToPreview = yes && Boolean(conv.lastPreview) && conv.turns - conv.lastPreview!.turn === conv.yesSinceLastPreview;
  if (/\b(?:cancel|cancle|call (?:it )?off|abort|don'?t want (?:it|the order|my order)|stop (?:the|my) order|radd|cancel kar)\b/i.test(message)) conv.cancelAskedTurn = conv.turns;
  const cancelAsked = conv.cancelAskedTurn !== undefined && (conv.cancelAskedTurn === conv.turns || (conv.turns - conv.cancelAskedTurn <= 2 && (yes || /\b(?:the|that|this|it|order|one|tg-)\b/i.test(message))));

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
      // What is in the user's cart is real by definition: Genie may name it.
      for (const i of c?.items ?? []) { conv.known.add(i.name.toLowerCase()); conv.known.add(dishBaseName(i.name).toLowerCase()); }
      if (c?.restaurant?.name) conv.known.add(c.restaurant.name.toLowerCase());
      return c?.items?.length ? `${c.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')} from ${c.restaurant?.name ?? 'one restaurant'}, total ₹${c.total}` : 'empty';
    };
    const cartText = await currentCartText();
    const usualIs = await usualDish(user);
    if (usualIs) { conv.known.add(usualIs.name.toLowerCase()); conv.known.add(dishBaseName(usualIs.name).toLowerCase()); conv.known.add(usualIs.restaurant.toLowerCase()); }
    const usual = await usualOrder(user);
    // Weather is a nice-to-have: never hold the reply for it (cached after the first lookup).
    const weather = await Promise.race([cityWeather(user.city), new Promise<null>((r) => setTimeout(() => r(null), 300))]);
    const llmTools: LlmTool[] = tools.map((t) => {
      const { $schema: _ignored, ...parameters } = t.inputSchema as Record<string, unknown>;
      return { name: t.name, description: t.description ?? t.name, parameters };
    });

    // Fast path: a clear "yes" to the preview on screen needs no model. The rules are code
    // anyway (gatePlaceOrder), and skipping two model calls makes confirming instant.
    if (yesToPreview && conv.lastPreview && conv.lastCart === cartText) {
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
        const hi = isHinglish(message);
        reply = order.order_id
          ? hi
            ? `Ho gaya! ${order.restaurant?.name} se aapka order place ho gaya hai: ₹${order.total}, lagbhag ${order.eta_minutes} minute mein pahunchega. Track live dabakar dekhiye.`
            : `Done! Your order from ${order.restaurant?.name} is placed: ₹${order.total}, arriving in about ${order.eta_minutes} minutes. Tap Track live to follow it.`
          : '';
        if (!order.order_id) {
          // The preview expired or the cart changed: make a fresh one instead of repeating an error.
          conv.lastPreview = undefined;
          const again = (await callTool('preview_order', {})) as { total?: number; eta_minutes?: number; error?: { message?: string } };
          toolCalls++;
          reply = again.error
            ? (hi ? `Order place nahi ho paya: ${again.error.message ?? 'dobara try kijiye.'}` : `I couldn't place it: ${again.error.message ?? 'please try again.'}`)
            : (hi ? `Woh preview purana ho gaya tha, yeh naya hai: total ₹${again.total}, lagbhag ${again.eta_minutes} min. Order place kar doon?` : `That preview had expired, so here is a fresh one: total ₹${again.total}, about ${again.eta_minutes} min. Shall I place it?`);
        }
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

    // Instant replies, no model: greetings and thanks, and picking a dish card that is on screen.
    const talk = newUnchecked.length ? null : smallTalk(message);
    if (talk) {
      const reply = smallTalkReply(talk, user, usual, isHinglish(message) || /namaste|namaskar/i.test(message));
      conv.contents.push({ role: 'user', parts: [{ text: message }] }, { role: 'model', parts: [{ text: reply }], producedBy: 'genie' });
      emit({ type: 'text', delta: reply });
      conv.updatedAt = Date.now();
      emit({ type: 'done', usage, tool_calls: 0, ms: Date.now() - started, llm_ms: [], model: 'none (instant reply)' });
      return;
    }
    const pick = conv.lastCards?.length ? pickFromShown(message, conv.lastCards.length) : null;
    if (pick) {
      const card = conv.lastCards![pick.index]!;
      cartAsked = true; // the user picked this card themselves
      // "the first one" after asking for 10 means 10 of it (the substitute keeps the quantity asked for).
      const quantity = pick.explicit ? pick.quantity : conv.wantedQuantity?.quantity ?? pick.quantity;
      const addArgs = { dish_id: card.id, quantity };
      const added = await callTool('add_to_cart', addArgs);
      toolCalls++;
      // Anything unusual (another restaurant in the cart, over a limit) goes to the model to explain.
      if (!added.error) {
        const preview = await callTool('preview_order', {});
        toolCalls++;
        const p = preview as { total?: number; eta_minutes?: number; requires_second_confirmation?: boolean; error?: unknown };
        const hi = isHinglish(message);
        conv.wantedQuantity = undefined;
        conv.lastCards = undefined;
        const what = `${quantity} × **${card.name}**`;
        const reply = p.error
          ? hi ? `${what} cart mein daal diya.` : `Added ${what} from ${card.restaurant_name}.`
          : hi
            ? `${what} (${card.restaurant_name}) cart mein daal diya. Total ₹${p.total}, lagbhag ${p.eta_minutes} min.${p.requires_second_confirmation ? ' Yeh ₹2,000 se zyada hai, isliye do baar confirm karna hoga.' : ''} Order place kar doon?`
            : `Added ${what} from ${card.restaurant_name}. Total ₹${p.total}, about ${p.eta_minutes} min.${p.requires_second_confirmation ? " It's above ₹2,000, so I'll ask you to confirm twice." : ''} Shall I place it?`;
        const sig = 'skip_thought_signature_validator';
        conv.contents.push(
          { role: 'user', parts: [{ text: message }] },
          { role: 'model', parts: [{ functionCall: { id: 'pick', name: 'add_to_cart', args: addArgs }, thoughtSignature: sig }], producedBy: 'genie' },
          { role: 'user', parts: [{ functionResponse: { id: 'pick', name: 'add_to_cart', response: added } }] },
          { role: 'model', parts: [{ functionCall: { id: 'pick2', name: 'preview_order', args: {} }, thoughtSignature: sig }], producedBy: 'genie' },
          { role: 'user', parts: [{ functionResponse: { id: 'pick2', name: 'preview_order', response: preview } }] },
          { role: 'model', parts: [{ text: reply }], producedBy: 'genie' },
        );
        emit({ type: 'text', delta: reply });
        conv.lastCart = await currentCartText();
        conv.updatedAt = Date.now();
        emit({ type: 'done', usage, tool_calls: toolCalls, ms: Date.now() - started, llm_ms: [], model: 'none (picked in code)' });
        return;
      }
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
    let groundingRetried = false;
    let forceNext = false;
    for (; step < MAX_STEPS; step++) {
      if (signal?.aborted) throw new Error('aborted: the client left'); // don't keep changing the cart for nobody
      let parts: LlmPart[] = [];
      const callStarted = Date.now();
      const system = systemPrompt({ name: user.name, city: user.city, address: user.address, diet: user.diet as Diet, allergens: user.allergens, budget: user.budget, cart: cartText, usual, unchecked: conv.unchecked, weather: weather ? `${weather.description}, ${weather.temp_c}°C` : undefined }, conv.limits);
      // A model can fail halfway through a reply (overloaded). If nothing reached the user yet,
      // run the step again: the adapter has benched that model, so another one answers.
      for (let attempt = 0; ; attempt++) {
        parts = [];
        let shown = false;
        try {
          // First step of a reply: Genie must look (search, menu, cart) before it answers, so it
          // can't suggest dishes from general knowledge. Found by the evals ("Chicken Curry").
          // The text is held until the step ends, so it can be checked before anyone sees it.
          for await (const chunk of llm.stream({ system, contents: conv.contents, tools: llmTools, signal, forceTool: step === 0 || forceNext })) {
            for (const p of chunk.parts) parts.push(p);
            if (chunk.usage) { usage.input += chunk.usage.input; usage.output += chunk.usage.output; usage.thoughts += chunk.usage.thoughts; }
          }
          break;
        } catch (err) {
          if (shown || attempt >= 2 || signal?.aborted) throw err;
        }
      }
      llmMs.push(Date.now() - callStarted);
      forceNext = false;
      const calls = parts.filter((p) => p.functionCall?.name);
      const stepText = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('');

      // Grounding, in code: a final reply may only name dishes and restaurants that Twiggy's tools
      // returned in this conversation. Otherwise it is not shown; Genie must search and answer again.
      let finalText = stepText;
      if (calls.length === 0 && groundingRetried && unknownNames(stepText, conv.known, message).length) {
        // Still naming things Twiggy doesn't have after a retry: code writes the reply from real results.
        finalText = groundedFallback(seenDishes, isHinglish(message));
        parts = [{ text: finalText }];
      }
      if (calls.length === 0 && !groundingRetried) {
        const unknown = unknownNames(stepText, conv.known, message);
        if (unknown.length) {
          groundingRetried = true;
          forceNext = true;
          const last = conv.contents.at(-1)!;
          const note = { text: `[Note from the app, not the user: ${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not in Twiggy's results. Search with search_restaurants or get_menu first, and name only dishes and restaurants that the results contain.]` };
          if (last.role === 'user') conv.contents[conv.contents.length - 1] = { ...last, parts: [...last.parts, note] };
          else conv.contents.push({ role: 'user', parts: [note] });
          continue;
        }
      }
      if (finalText) { emit({ type: 'text', delta: finalText }); replyText += finalText; }
      conv.contents.push({ role: 'model', parts: parts.length ? parts : [{ text: '' }], producedBy: llm.model });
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
    conv.lastCards = cards.length ? cards : undefined; // "the first one" means the latest suggestions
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

    // Changing or cancelling needs the user's own words too, not a model's (or a restaurant description's) idea.
    if ((name === 'update_cart_item' || name === 'clear_cart') && !cartAsked && !/\b(?:clear|empty|remove|delete|start over|start again|fresh cart|new cart|hatao|hata do|khali|don'?t want|do not want|take (?:out|off)|drop|cancel|scrap|forget|only|just|less|fewer|more|nahi chahiye|nahin chahiye|nikal|kam kar|no (?:need|more)|without)\b/i.test(message)) {
      emit({ type: 'tool_start', id, name, summary: 'waiting for you to ask', args: {} });
      emit({ type: 'tool_end', id, ok: false, summary: 'your cart is only changed when you ask', ms: 0, code: 'USER_CHOICE_REQUIRED' });
      return { error: { code: 'USER_CHOICE_REQUIRED', message: 'The user has not asked to change the cart. Do not change it; ask what they would like.' } };
    }
    if (name === 'cancel_order' && !cancelAsked) {
      emit({ type: 'tool_start', id, name, summary: 'waiting for you to ask', args: {} });
      emit({ type: 'tool_end', id, ok: false, summary: 'an order is only cancelled when you ask', ms: 0, code: 'USER_CHOICE_REQUIRED' });
      return { error: { code: 'USER_CHOICE_REQUIRED', message: 'The user has not asked to cancel an order. Do not cancel anything.' } };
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
    const seenNow = foundDishes(name, data);
    emit({ type: 'tool_end', id, ok: true, summary: textOf(result).split('\n\n')[0]!.slice(0, 140), ms, ...(seenNow ? { found: seenNow.found, found_total: seenNow.total } : {}) });
    rememberDishes(name, data);
    collectNames(data, conv.known);
    if (name === 'preview_order') {
      conv.lastPreview = { id: String(data.confirmation_id), total: Number(data.total), requiresSecond: Boolean(data.requires_second_confirmation), turn: conv.turns };
      conv.yesSinceLastPreview = 0;
      emit({ type: 'preview', preview: data });
    }
    if (name === 'place_order') {
      conv.lastPreview = undefined;
      conv.lastCards = undefined; // "the first one" no longer refers to anything
      conv.yesSinceLastPreview = 0;
      emit({ type: 'order', order: data });
    }
    if (CART_CHANGING.has(name)) emit({ type: 'cart' });
    if (name === 'add_to_cart') conv.wantedQuantity = undefined;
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
    if (tool === 'search_restaurants') {
      for (const r of (data.results as Array<R & { top_dishes: D[] }>) ?? []) add(r, r.top_dishes);
      for (const r of ((data.closest as { results?: Array<R & { top_dishes: D[] }> } | undefined)?.results ?? [])) add(r, r.top_dishes);
    }
    if (tool === 'get_menu' && data.restaurant) add(data.restaurant as R, data.dishes as D[]);
  }

  function gatePlaceOrder(): { code: string; message: string; summary: string } | null {
    if (!conv.lastPreview) {
      return { code: 'PREVIEW_REQUIRED', message: 'Call preview_order first and show the preview to the user.', summary: 'needs a preview first' };
    }
    // The yes must answer a preview the user has already seen: one made in an earlier turn. A
    // preview made in this same turn has not been shown yet, whatever the user's message was.
    if (!yes || conv.lastPreview.turn >= conv.turns) {
      return { code: 'USER_CONFIRMATION_REQUIRED', message: 'The user has not said yes to this preview yet. Show it and ask "Shall I place it?", then wait for their reply.', summary: 'waiting for your yes' };
    }
    // A yes that came after some other exchange may be answering that, not the order.
    if (!yesToPreview) {
      return { code: 'USER_CONFIRMATION_REQUIRED', message: 'The user\'s yes may be answering your last question, not the order. Call preview_order again, show it and ask "Shall I place it?".', summary: 'needs a fresh preview first' };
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

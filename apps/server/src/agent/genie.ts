import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { normalizeAllergens, type Diet } from '@twiggy/shared';
import type { User } from '../db/schema';
import { createTwiggyMcpServer } from '../mcp/tools';
import { isAffirmative, mergeLimits, parseLimits, type StatedLimits } from './limits';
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
  | { type: 'tool_start'; id: string; name: string; summary: string }
  | { type: 'tool_end'; id: string; ok: boolean; summary: string; ms: number; code?: string }
  | { type: 'preview'; preview: Record<string, unknown> }
  | { type: 'order'; order: Record<string, unknown> }
  | { type: 'cart' }
  | { type: 'error'; message: string }
  | { type: 'done'; usage: LlmUsage; tool_calls: number; ms: number; llm_ms: number[]; model: string };

// ------------------------------------------------------------------ conversations

export interface Conversation {
  id: string;
  userId: string;
  contents: LlmContent[];
  limits: StatedLimits;
  lastPreview?: { id: string; total: number; requiresSecond: boolean };
  /** Clear "yes" messages since the latest preview. */
  yesSinceLastPreview: number;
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
  const s = parts.join(' · ') || 'no filters';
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
  emit({ type: 'meta', conversation_id: conv.id });

  // Code-level state from the user's own words (never from tool output).
  conv.limits = mergeLimits(conv.limits, parseLimits(message));
  const yes = isAffirmative(message);
  conv.yesSinceLastPreview = yes && conv.lastPreview ? conv.yesSinceLastPreview + 1 : 0;

  const server = createTwiggyMcpServer(user);
  const client = new Client({ name: 'genie', version: '1.0.0' });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await server.connect(serverT);
  await client.connect(clientT);

  const historyLength = conv.contents.length;
  try {
    const { tools } = await client.listTools();
    const llmTools: LlmTool[] = tools.map((t) => {
      const { $schema: _ignored, ...parameters } = t.inputSchema as Record<string, unknown>;
      return { name: t.name, description: t.description ?? t.name, parameters };
    });

    conv.contents.push({ role: 'user', parts: [{ text: message }] });

    let step = 0;
    for (; step < MAX_STEPS; step++) {
      const parts: LlmPart[] = [];
      const callStarted = Date.now();
      const system = systemPrompt({ name: user.name, city: user.city, address: user.address, diet: user.diet as Diet, allergens: user.allergens, budget: user.budget }, conv.limits);
      for await (const chunk of llm.stream({ system, contents: conv.contents, tools: llmTools, signal })) {
        for (const p of chunk.parts) {
          parts.push(p);
          if (p.text && !p.thought) emit({ type: 'text', delta: p.text });
        }
        if (chunk.usage) { usage.input += chunk.usage.input; usage.output += chunk.usage.output; usage.thoughts += chunk.usage.thoughts; }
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
    if (step === MAX_STEPS) emit({ type: 'error', message: 'That took too many steps. Could you say it a little differently?' });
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

    if (name === 'place_order') {
      const blocked = gatePlaceOrder();
      if (blocked) {
        emit({ type: 'tool_start', id, name, summary: 'waiting for your confirmation' });
        emit({ type: 'tool_end', id, ok: false, summary: blocked.summary, ms: 0, code: blocked.code });
        return { error: { code: blocked.code, message: blocked.message } };
      }
      // The server, not the model, decides which preview is being approved.
      args = { confirmation_id: conv.lastPreview!.id, ...(conv.lastPreview!.requiresSecond ? { acknowledged_total: conv.lastPreview!.total } : {}) };
    }

    emit({ type: 'tool_start', id, name, summary: name === 'place_order' ? `the preview you said yes to (₹${conv.lastPreview!.total})` : argSummary(args) });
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
    return data;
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

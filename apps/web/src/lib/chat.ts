import type { Dish, Order, Preview } from './types';

/**
 * Genie chat stream (server-sent events over POST /api/chat).
 * Events: meta {conversation_id} · text {delta} · tool_start {id, name, summary} · tool_end {id, ok, summary, ms}
 *         preview {preview} · order {order} · cart {} · error {message} · done {}
 */
export type ChatEvent =
  | { type: 'meta'; conversation_id: string }
  | { type: 'text'; delta: string }
  | { type: 'tool_start'; id: string; name: string; summary: string; args?: Record<string, unknown> }
  | { type: 'tool_end'; id: string; ok: boolean; summary: string; ms: number; code?: string; found?: Array<{ name: string; restaurant: string; price: number; image_url: string }>; found_total?: number }
  | { type: 'preview'; preview: Preview }
  | { type: 'order'; order: Order }
  | { type: 'cart' }
  | { type: 'dishes'; dishes: Dish[] }
  | { type: 'error'; message: string }
  | { type: 'done' };

export async function streamChat(body: { message: string; conversation_id?: string }, onEvent: (e: ChatEvent) => void, signal?: AbortSignal) {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
    signal,
  });
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(data.error?.message ?? 'Genie could not answer just now. Please try again.');
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const type = /^event: (.+)$/m.exec(chunk)?.[1];
      const data = /^data: (.*)$/m.exec(chunk)?.[1];
      if (type && data) onEvent({ type, ...JSON.parse(data) } as ChatEvent);
    }
  }
}

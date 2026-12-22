import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CartPanel } from '../components/CartPanel';
import { Icon, type IconName } from '../components/Icon';
import { Journey } from '../components/Journey';
import { PreviewCard } from '../components/PreviewCard';
import { TopBar } from '../components/TopBar';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useCart } from '../lib/cart';
import { streamChat } from '../lib/chat';
import type { Order, Preview } from '../lib/types';

type Item =
  | { id: string; kind: 'user'; text: string }
  | { id: string; kind: 'bot'; text: string; streaming: boolean }
  | { id: string; kind: 'tool'; name: string; summary: string; result?: string; ms?: number; ok?: boolean; held?: boolean }
  | { id: string; kind: 'preview'; preview: Preview }
  | { id: string; kind: 'order'; order: Order }
  | { id: string; kind: 'notice'; text: string };

const TOOL_ICON: Record<string, IconName> = { search_restaurants: 'search', get_menu: 'store', add_to_cart: 'cart', update_cart_item: 'cart', view_cart: 'cart', preview_order: 'receipt', place_order: 'receipt', track_order: 'bag', cancel_order: 'bag' };
let seq = 0;
const nextId = () => `i${++seq}`;

function greeting() {
  const h = new Date().getHours();
  return h < 11 ? 'Good morning' : h < 16 ? 'Good afternoon' : h < 19 ? 'Good evening' : 'Good evening';
}
function suggestions() {
  const h = new Date().getHours();
  if (h >= 6 && h < 11) return ['A light South Indian breakfast', 'Idli or dosa under ₹200', 'My usual'];
  if (h >= 11 && h < 16) return ['Lunch under ₹300', 'Something quick, in 30 minutes', 'A healthy bowl'];
  if (h >= 16 && h < 19) return ['A spicy snack', 'Chaat under ₹150', 'Something sweet'];
  return ['A light dinner', 'Spicy, under ₹300', 'Biryani for two'];
}

/** Bold markdown only (**text**); everything else stays plain text. */
function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return <>{parts.map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : <span key={i}>{p}</span>))}</>;
}

/** Safety holds by the server (not failures): Genie waits for the user's yes. */
const HELD = new Set(['USER_CONFIRMATION_REQUIRED', 'SECOND_CONFIRMATION_REQUIRED', 'PREVIEW_REQUIRED']);

export function Genie() {
  const { user } = useAuth();
  const { refresh } = useCart();
  const [items, setItems] = useState<Item[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const conv = useRef<string | undefined>(undefined);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' }); }, [items]);

  const push = (it: Item) => setItems((xs) => [...xs, it]);
  const patch = (id: string, fn: (it: Item) => Item) => setItems((xs) => xs.map((x) => (x.id === id ? fn(x) : x)));

  const send = useCallback(async (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    setInput('');
    setBusy(true);
    push({ id: nextId(), kind: 'user', text: message });
    let botId: string | null = null;
    try {
      await streamChat({ message, conversation_id: conv.current }, (e) => {
        switch (e.type) {
          case 'meta': conv.current = e.conversation_id; break;
          case 'text':
            if (!botId) { botId = nextId(); const id = botId; push({ id, kind: 'bot', text: e.delta, streaming: true }); }
            else patch(botId, (it) => (it.kind === 'bot' ? { ...it, text: it.text + e.delta } : it));
            break;
          case 'tool_start': botId = null; push({ id: e.id, kind: 'tool', name: e.name, summary: e.summary }); break;
          case 'tool_end': patch(e.id, (it) => (it.kind === 'tool' ? { ...it, result: e.summary, ms: e.ms, ok: e.ok, held: HELD.has(e.code ?? '') } : it)); break;
          case 'preview': push({ id: nextId(), kind: 'preview', preview: e.preview }); break;
          case 'order': push({ id: nextId(), kind: 'order', order: e.order }); break;
          case 'cart': void refresh(); break;
          case 'error': push({ id: nextId(), kind: 'notice', text: e.message }); break;
          default: break;
        }
      });
    } catch (e) {
      push({ id: nextId(), kind: 'notice', text: errorMessage(e) });
    } finally {
      setItems((xs) => xs.map((x) => (x.kind === 'bot' && x.streaming ? { ...x, streaming: false } : x)));
      setBusy(false);
      void refresh();
    }
  }, [busy, refresh]);

  const review = useCallback(async () => {
    const preview = await api<Preview>('/orders/preview', { method: 'POST' });
    push({ id: nextId(), kind: 'preview', preview });
    setCartOpen(false);
  }, []);
  const placed = useCallback((order: Order) => { push({ id: nextId(), kind: 'order', order }); void refresh(); }, [refresh]);

  const submit = (e: FormEvent) => { e.preventDefault(); void send(input); };

  return (
    <div className="app genie">
      <TopBar onCart={() => setCartOpen((o) => !o)} />
      <div className="main">
        <section className="chat" aria-label="Chat with Genie">
          <div className="log" ref={log} aria-live="polite">
            <div className="greet">
              <p className="hello">{greeting()}, {user?.name.split(' ')[0]}</p>
              <p className="muted">Tell me what you feel like. I'll only suggest food that fits your diet and allergies, and I'll always show you a preview before ordering.</p>
              <div className="sugg">{suggestions().map((s) => <button key={s} className="pill" type="button" disabled={busy} onClick={() => send(s)}>{s}</button>)}</div>
            </div>
            {items.map((it) => {
              switch (it.kind) {
                case 'user': return <div key={it.id} className="msg user enter"><p>{it.text}</p></div>;
                case 'bot': return <div key={it.id} className="msg bot enter"><p><Rich text={it.text} />{it.streaming && <span className="caret" />}</p></div>;
                case 'tool': return (
                  <div key={it.id} className={`tool enter ${it.result === undefined ? 'running' : 'done'}${it.held ? ' held' : it.ok === false ? ' failed' : ''}`}>
                    <span className="ic"><Icon name={TOOL_ICON[it.name] ?? 'spark'} /></span>
                    <span className="tool-txt"><b>{it.name}</b> · {it.summary}</span>
                    <span className="tool-res">{it.result === undefined ? <span className="spinner" aria-hidden="true" /> : <span className="ms" title={it.result}>{it.result}{it.held ? '' : ` · ${it.ms} ms`}</span>}</span>
                  </div>
                );
                case 'preview': return <PreviewCard key={it.id} preview={it.preview} onPlaced={placed} onRefresh={() => void review().catch((e) => push({ id: nextId(), kind: 'notice', text: errorMessage(e) }))} />;
                case 'order': return <Journey key={it.id} initial={it.order} />;
                default: return <div key={it.id} className="notice enter" role="alert">{it.text}</div>;
              }
            })}
            {busy && !items.some((x) => x.kind === 'bot' && x.streaming) && <div className="typing enter" aria-label="Genie is thinking"><i /><i /><i /></div>}
          </div>
          <form className="composer" onSubmit={submit}>
            <label className="sr" htmlFor="ask">Message Genie</label>
            <input id="ask" autoComplete="off" placeholder="Tell Genie what you feel like…" value={input} onChange={(e) => setInput(e.target.value)} disabled={busy} />
            <button className="iconbtn send" type="submit" aria-label="Send" disabled={busy || !input.trim()}><Icon name="send" /></button>
          </form>
        </section>
        <CartPanel open={cartOpen} onClose={() => setCartOpen(false)} onReview={review} />
      </div>
    </div>
  );
}

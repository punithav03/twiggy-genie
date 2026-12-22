import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { ALLERGEN_LABELS, DIET_LABELS, dishBaseName, type Allergen } from '@twiggy/shared';
import { DishCard, DishImage } from '../components/DishCard';
import { Icon, type IconName } from '../components/Icon';
import { OrderChip } from '../components/OrderChip';
import { PreviewCard } from '../components/PreviewCard';
import { TopBar } from '../components/TopBar';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useCart } from '../lib/cart';
import { streamChat } from '../lib/chat';
import { useTracker } from '../lib/tracker';
import type { Dish, Order, Preview, SearchResult, User } from '../lib/types';

type Item =
  | { id: string; kind: 'user'; text: string }
  | { id: string; kind: 'bot'; text: string; streaming: boolean }
  | { id: string; kind: 'tool'; name: string; summary: string; result?: string; ms?: number; ok?: boolean; held?: boolean }
  | { id: string; kind: 'preview'; preview: Preview; closed?: boolean }
  | { id: string; kind: 'order'; order: Order }
  | { id: string; kind: 'dishes'; dishes: Dish[] }
  | { id: string; kind: 'notice'; text: string };

const TOOL_ICON: Record<string, IconName> = { search_restaurants: 'search', get_menu: 'store', add_to_cart: 'cart', update_cart_item: 'cart', view_cart: 'cart', preview_order: 'receipt', place_order: 'receipt', track_order: 'bag', cancel_order: 'bag' };
/** Plain words for each step, shown on phones instead of the technical trace. */
const TOOL_LABEL: Record<string, string> = { search_restaurants: 'Searching restaurants', get_menu: 'Reading the menu', add_to_cart: 'Adding to your cart', update_cart_item: 'Updating your cart', view_cart: 'Checking your cart', clear_cart: 'Clearing your cart', preview_order: 'Preparing your preview', place_order: 'Placing your order', track_order: 'Checking your order', cancel_order: 'Cancelling your order', get_profile: 'Checking your profile' };

/** Safety holds by the server (not failures): Genie waits for the user's yes. */
const HELD = new Set(['USER_CONFIRMATION_REQUIRED', 'SECOND_CONFIRMATION_REQUIRED', 'PREVIEW_REQUIRED', 'USER_CHOICE_REQUIRED']);
let seq = 0;
const nextId = () => `i${++seq}`;

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

/** Suggestions made for this person: time of day, diet, allergies, and what they ordered before. */
function suggestionsFor(user: User, lastDish: string | null): Array<{ icon: IconName; text: string }> {
  const h = new Date().getHours();
  const meal: { icon: IconName; text: string } =
    h >= 5 && h < 11 ? { icon: 'clock', text: 'A South Indian breakfast, under ₹200' }
      : h < 16 ? { icon: 'clock', text: 'Lunch under ₹300, in 40 minutes' }
        : h < 19 ? { icon: 'flame', text: 'A spicy evening snack' }
          : { icon: 'clock', text: 'A light dinner, not too spicy' };
  const byDiet: Record<User['diet'], string> = {
    veg: 'Something spicy with paneer, under ₹300',
    jain: 'A Jain-friendly thali',
    eggetarian: 'Egg biryani for two',
    nonveg: 'Chettinad chicken, extra spicy',
  };
  const out: Array<{ icon: IconName; text: string }> = [];
  if (lastDish) out.push({ icon: 'receipt', text: `My usual: ${lastDish}` });
  out.push(meal, { icon: 'flame', text: byDiet[user.diet] });
  out.push(user.allergens.length ? { icon: 'shield', text: `Something sweet, ${user.allergens.map((a) => ALLERGEN_LABELS[a as Allergen]?.toLowerCase() ?? a)[0]}-free` } : { icon: 'star', text: 'Something sweet' });
  out.push({ icon: 'spark', text: 'Healthy and quick, in 30 minutes' });
  return out.slice(0, 5);
}

/** Inline **bold** only; everything else stays plain text (never HTML). */
function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return <>{parts.map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : <span key={i}>{p}</span>))}</>;
}

/** Paragraphs and "* item" / "- item" / "1. item" lists from the model's light markdown. */
function Rich({ text }: { text: string }) {
  const blocks: Array<{ list: boolean; lines: string[] }> = [];
  for (const raw of text.replace(/\s+\*\s(?=\*\*)/g, '\n* ').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const item = /^(?:[*\-•]|\d+[.)])\s+(.*)$/.exec(line);
    const last = blocks[blocks.length - 1];
    if (item) { if (last?.list) last.lines.push(item[1]!); else blocks.push({ list: true, lines: [item[1]!] }); }
    else blocks.push({ list: false, lines: [line] });
  }
  return <>{blocks.map((b, i) => (b.list
    ? <ul key={i} className="rich-list">{b.lines.map((l, j) => <li key={j}><Inline text={l} /></li>)}</ul>
    : <span key={i} className="rich-p"><Inline text={b.lines[0]!} /></span>))}</>;
}

/** Runs a state change as a smooth "view transition" where the browser supports it. */
function transition(update: () => void) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (doc.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) doc.startViewTransition(() => flushSync(update));
  else update();
}

export function Genie() {
  const { user } = useAuth();
  const { refresh, cart, panelOpen } = useCart();
  const { notify } = useTracker();
  const [params, setParams] = useSearchParams();
  const [items, setItems] = useState<Item[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [lastDish, setLastDish] = useState<string | null>(null);
  const [popular, setPopular] = useState<Dish[]>([]);
  const conv = useRef<string | undefined>(undefined);
  const log = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const started = items.length > 0;

  // Personal touches for the start screen: last order and a few popular dishes nearby.
  useEffect(() => {
    api<{ orders: Order[] }>('/orders').then((r) => {
      const last = r.orders.find((o) => o.status !== 'CANCELLED');
      if (last?.items[0]) setLastDish(dishBaseName(last.items[0].name));
    }).catch(() => undefined);
    api<SearchResult>('/restaurants?limit=8').then((r) => {
      const seen = new Set<string>();
      const picks: Dish[] = [];
      for (const rest of r.results) for (const d of rest.top_dishes) {
        const base = dishBaseName(d.name);
        if (seen.has(base) || picks.length >= 4) continue;
        seen.add(base);
        picks.push({ ...d, restaurant_name: rest.name, restaurant_id: rest.id });
      }
      setPopular(picks);
    }).catch(() => undefined);
  }, []);

  useEffect(() => { if (started) log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' }); }, [items, started]);
  useEffect(() => { box.current?.focus(); }, [started]);

  // Grow the message box with its text.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, started ? 160 : 220)}px`;
  }, [input, started]);

  const push = (it: Item) => setItems((xs) => [...xs, it]);
  const patch = (id: string, fn: (it: Item) => Item) => setItems((xs) => xs.map((x) => (x.id === id ? fn(x) : x)));

  const send = useCallback(async (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    const first = { id: nextId(), kind: 'user' as const, text: message };
    transition(() => { setInput(''); setBusy(true); setItems((xs) => [...xs, first]); });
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
          case 'order': setItems((xs) => [...xs.map((x) => (x.kind === 'preview' ? { ...x, closed: true } : x)), { id: nextId(), kind: 'order', order: e.order }]); notify(e.order); break;
          case 'dishes': push({ id: nextId(), kind: 'dishes', dishes: e.dishes }); break;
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
  }, [busy, refresh, notify]);

  const review = useCallback(async () => {
    try {
      const preview = await api<Preview>('/orders/preview', { method: 'POST' });
      transition(() => push({ id: nextId(), kind: 'preview', preview }));
    } catch (e) {
      transition(() => push({ id: nextId(), kind: 'notice', text: errorMessage(e) }));
    }
  }, []);

  // "Review order" in the cart panel lands here with ?review=1.
  useEffect(() => {
    if (params.get('review') !== '1') return;
    setParams({}, { replace: true });
    void review();
  }, [params, setParams, review]);

  const placed = useCallback((order: Order) => {
    setItems((xs) => [...xs.map((x) => (x.kind === 'preview' ? { ...x, closed: true } : x)), { id: nextId(), kind: 'order', order }]);
    notify(order);
    void refresh();
  }, [refresh, notify]);

  const submit = (e: FormEvent) => { e.preventDefault(); void send(input); };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(input); }
  };

  const composer = (
    <form className={`composer2${started ? '' : ' big'}`} onSubmit={submit}>
      <label className="sr" htmlFor="ask">Message Genie</label>
      <textarea id="ask" ref={box} rows={started ? 1 : 3} autoComplete="off" placeholder={started ? 'Reply to Genie…' : 'What are you in the mood for? e.g. “something spicy under ₹300, in 30 minutes”'} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={onKey} disabled={busy} />
      <div className="c2-row">
        {!started && user && (
          <span className="c2-hint"><Icon name="shield" />{DIET_LABELS[user.diet]}{user.allergens.length ? ` · no ${user.allergens.map((a) => ALLERGEN_LABELS[a as Allergen]?.toLowerCase() ?? a).join(', ')}` : ''}<span className="c2-more"> · checked on every order</span></span>
        )}
        <button className="iconbtn send" type="submit" aria-label="Send" disabled={busy || !input.trim()}>{busy ? <span className="spinner light" aria-hidden="true" /> : <Icon name="send" />}</button>
      </div>
    </form>
  );

  return (
    <div className={`app genie${panelOpen ? ' cart-open' : ''}`}>
      <TopBar />
      <main className={`gstage${started ? ' started' : ''}`} aria-label="Chat with Genie">
        {!started ? (
          <section className="landing">
            <div className="land-mark" aria-hidden="true"><Icon name="spark" /></div>
            <h1 className="land-hello">{greeting()}, {user?.name.split(' ')[0]}</h1>
            <p className="land-sub">What would you like to eat today?</p>
            {composer}
            {user && (
              <div className="land-sugg" aria-label="Suggestions">
                {suggestionsFor(user, lastDish).map((s) => (
                  <button key={s.text} className="sugg-chip" type="button" disabled={busy} onClick={() => void send(s.text)}><Icon name={s.icon} />{s.text}</button>
                ))}
              </div>
            )}
            {popular.length > 0 && (
              <div className="land-pop">
                <p className="land-pop-h">Popular near you in {user?.city}</p>
                <div className="pop-row">
                  {popular.map((d) => (
                    <button key={d.id} type="button" className="pop-tile" disabled={busy} onClick={() => void send(`I'd like the ${d.name} from ${d.restaurant_name}`)}>
                      <DishImage name={d.name} src={d.image_url} />
                      <span className="pop-txt"><b>{dishBaseName(d.name)}</b><span>{d.restaurant_name} · ₹{d.price}</span></span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {cart && cart.item_count > 0 && <p className="land-cart">You have {cart.item_count} item{cart.item_count > 1 ? 's' : ''} in your cart. <button type="button" className="linkbtn" onClick={() => void review()}>Review order</button></p>}
          </section>
        ) : (
          <>
            <div className="log2" ref={log} aria-live="polite">
              <div className="log-inner">
                {items.map((it) => {
                  switch (it.kind) {
                    case 'user': return <div key={it.id} className="msg user enter"><p>{it.text}</p></div>;
                    case 'bot': return <div key={it.id} className="msg bot enter"><span className="bot-av" aria-hidden="true"><Icon name="spark" /></span><p className="rich"><Rich text={it.text} />{it.streaming && <span className="caret" />}</p></div>;
                    case 'tool': return (
                      <div key={it.id} className={`tool enter ${it.result === undefined ? 'running' : 'done'}${it.held ? ' held' : it.ok === false ? ' failed' : ''}`}>
                        <span className="ic"><Icon name={TOOL_ICON[it.name] ?? 'spark'} /></span>
                        <span className="tool-txt"><b className="t-name">{it.name}</b><span className="t-sum">{it.summary && <> · {it.summary}</>}</span><span className="t-label">{it.held ? 'Waiting for you' : TOOL_LABEL[it.name] ?? it.name}</span></span>
                        <span className="tool-res">{it.result === undefined ? <span className="spinner" aria-hidden="true" /> : <span className="ms" title={it.result}>{it.result}{it.held ? '' : ` · ${it.ms} ms`}</span>}</span>
                      </div>
                    );
                    case 'preview': return <PreviewCard key={it.id} preview={it.preview} closed={it.closed} onPlaced={placed} onRefresh={() => void review()} />;
                    case 'order': return <OrderChip key={it.id} initial={it.order} />;
                    case 'dishes': return <div key={it.id} className="dish-row enter" aria-label="Suggested dishes">{it.dishes.map((d) => <DishCard key={d.id} dish={d} />)}</div>;
                    default: return <div key={it.id} className="notice enter" role="alert">{it.text}</div>;
                  }
                })}
                {busy && !items.some((x) => x.kind === 'bot' && x.streaming) && <div className="typing enter" aria-label="Genie is thinking"><i /><i /><i /></div>}
              </div>
            </div>
            <div className="dock">{composer}</div>
          </>
        )}
      </main>
    </div>
  );
}

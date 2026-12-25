import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { useSearchParams, Link } from 'react-router-dom';
import { ALLERGEN_LABELS, DIET_LABELS, dishBaseName, type Allergen } from '@twiggy/shared';
import { DishCard, DishImage } from '../components/DishCard';
import { createPortal } from 'react-dom';
import { Mark } from '../components/Brand';
import { DishSheet } from '../components/DishSheet';
import { Icon, type IconName } from '../components/Icon';
import { OrderChip } from '../components/OrderChip';
import { PreviewCard } from '../components/PreviewCard';
import { Steps, type Step, Thinking } from '../components/Steps';
import { TopBar } from '../components/TopBar';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useCart } from '../lib/cart';
import { streamChat } from '../lib/chat';
import { useTracker } from '../lib/tracker';
import { spokenReply, useListen, useSpeak } from '../lib/voice';
import { SpeakingPill, VoiceReplies, VoiceSheet } from '../components/Voice';
import type { Dish, Order, Preview, SearchResult, User } from '../lib/types';

type Item =
  | { id: string; kind: 'user'; text: string }
  | { id: string; kind: 'bot'; text: string; streaming: boolean }
  | ({ kind: 'tool' } & Step)
  | { id: string; kind: 'preview'; preview: Preview; closed?: boolean }
  | { id: string; kind: 'order'; order: Order }
  | { id: string; kind: 'dishes'; dishes: Dish[] }
  | { id: string; kind: 'notice'; text: string }
  | { id: string; kind: 'status'; order: Order };

/** Safety holds by the server (not failures): Genie waits for the user's yes. */
const HELD = new Set(['USER_CONFIRMATION_REQUIRED', 'SECOND_CONFIRMATION_REQUIRED', 'PREVIEW_REQUIRED', 'USER_CHOICE_REQUIRED']);
let seq = 0;
const nextId = () => `i${++seq}`;

/** The chat is kept while you look at Restaurants, Orders or your profile and come back (per signed-in user). */
const kept = new Map<string, { items: unknown[]; conv?: string }>();

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

/** Suggestions made for this person: time of day, diet, allergies, and what they ordered before. */
function suggestionsFor(user: User, lastDish: string | null, habit = false): Array<{ icon: IconName; text: string }> {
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
  if (lastDish) out.push({ icon: 'receipt', text: habit ? `My usual: ${lastDish}` : `Order ${lastDish} again` });
  out.push(meal, { icon: 'flame', text: byDiet[user.diet] });
  out.push(user.allergens.length ? { icon: 'shield', text: `Something sweet, ${user.allergens.map((a) => ALLERGEN_LABELS[a as Allergen]?.toLowerCase() ?? a)[0]}-free` } : { icon: 'star', text: 'Something sweet' });
  out.push({ icon: 'spark', text: 'Healthy and quick, in 30 minutes' });
  return out.slice(0, 5);
}

/** Craving tiles: one per cuisine, each with a photo the user can actually eat (no meat for vegetarians). */
function cravingsFor(user: User): Array<{ label: string; photo: string; ask: string }> {
  const meat = user.diet === 'nonveg';
  const all = [
    { label: 'Biryani', photo: meat ? 'Hyderabadi Chicken Biryani' : 'Veg Dum Biryani', ask: 'Show me biryani' },
    { label: 'South Indian', photo: 'Masala Dosa', ask: 'Show me South Indian food' },
    { label: 'North Indian', photo: meat ? 'Butter Chicken' : 'Paneer Butter Masala', ask: 'Show me North Indian food' },
    { label: 'Street food', photo: 'Pav Bhaji', ask: 'Show me street food' },
    { label: 'Chinese', photo: 'Veg Hakka Noodles', ask: 'Show me Chinese food' },
    { label: 'Healthy', photo: 'Quinoa Salad', ask: 'Something healthy' },
    { label: 'Desserts', photo: 'Gulab Jamun', ask: 'Show me desserts' },
    ...(meat ? [{ label: 'Seafood', photo: 'Prawn Curry', ask: 'Show me seafood' }] : [{ label: 'Thali', photo: 'Veg Thali', ask: 'Show me a veg thali' }]),
  ];
  return all;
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

/** What Genie says in the chat when the server pushes a new order status (G3). */
function statusLine(o: Order): { icon: IconName; text: string } {
  const eta = o.minutes_remaining > 0 ? ` About ${o.minutes_remaining} min to go.` : '';
  switch (o.status) {
    case 'ACCEPTED': return { icon: 'store', text: `${o.restaurant.name} accepted your order.${eta}` };
    case 'PREPARING': return { icon: 'chef', text: `Your food is being prepared.${eta}` };
    case 'OUT_FOR_DELIVERY': return { icon: 'scooter', text: `Your order is on the way.${eta}` };
    case 'DELIVERED': return { icon: 'check', text: 'Delivered. Enjoy your meal.' };
    case 'CANCELLED': return { icon: 'close', text: 'Your order was cancelled. Nothing was charged.' };
    default: return { icon: 'receipt', text: `Order placed with ${o.restaurant.name}.${eta}` };
  }
}

/** Groups consecutive tool steps so each reply shows one activity line. */
function groupSteps(items: Item[]): Array<Exclude<Item, { kind: 'tool' }> | Step[]> {
  const out: Array<Exclude<Item, { kind: 'tool' }> | Step[]> = [];
  for (const it of items) {
    if (it.kind === 'tool') {
      const last = out[out.length - 1];
      if (Array.isArray(last)) last.push(it);
      else out.push([it]);
    } else out.push(it);
  }
  return out;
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
  const { notify, open } = useTracker();
  const speak = useSpeak();
  const speakRef = useRef(speak);
  speakRef.current = speak;
  const listenState = useRef<'idle' | 'listening' | 'sending'>('idle');
  const voiceTurn = useRef(false);
  const [params, setParams] = useSearchParams();
  const [items, setItems] = useState<Item[]>(() => (kept.get(user?.id ?? '')?.items as Item[] | undefined)?.map((x) => (x.kind === 'bot' && x.streaming ? { ...x, streaming: false } : x)) ?? []);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  // The same "usual" Genie uses: the dish this user has ordered most often. Null for a new user.
  const [usual, setUsual] = useState<(Dish & { times: number; restaurant_open?: boolean }) | null>(null);
  const lastDish = usual ? dishBaseName(usual.name) : null;
  const [popular, setPopular] = useState<Dish[]>([]);
  const [nearby, setNearby] = useState<SearchResult['results']>([]);
  const [sheet, setSheet] = useState<Dish | null>(null); // the dish being chosen (asks how many)
  const [slot, setSlot] = useState<HTMLElement | null>(null); // where the Ask Genie box docks in the header
  const askRef = useRef<HTMLDivElement>(null);
  const landRef = useRef<HTMLElement>(null);
  const [weather, setWeather] = useState<{ text: string; icon: IconName } | null>(null);
  const conv = useRef<string | undefined>(kept.get(user?.id ?? '')?.conv);
  useEffect(() => { if (user?.id) kept.set(user.id, { items, conv: conv.current }); }, [items, user?.id]);
  // Leaving the page stops the reply that is still coming, and Genie's voice with it.
  const alive = useRef(true);
  const stream = useRef<AbortController | null>(null);
  const sending = useRef(false);
  const reviewing = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; stream.current?.abort(); }; }, []);
  const log = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const started = items.length > 0;

  // Personal touches for the start screen: last order and a few popular dishes nearby.
  useEffect(() => {
    api<{ usual: (Dish & { times: number; restaurant_open?: boolean }) | null }>('/usual').then((r) => setUsual(r.usual)).catch(() => undefined);
    api<{ weather: { suggestion: { text: string; icon: IconName } | null } | null }>('/weather')
      .then((r) => setWeather(r.weather?.suggestion ?? null))
      .catch(() => undefined);
    api<SearchResult>('/restaurants?limit=8').then((r) => {
      const seen = new Set<string>();
      const picks: Dish[] = [];
      for (const rest of r.results) for (const d of rest.top_dishes) {
        const base = dishBaseName(d.name);
        if (seen.has(base) || picks.length >= 8) continue;
        seen.add(base);
        picks.push({ ...d, restaurant_name: rest.name, restaurant_id: rest.id });
      }
      setPopular(picks);
      setNearby(r.results.slice(0, 4));
    }).catch(() => undefined);
  }, []);

  useEffect(() => { if (started) log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' }); }, [items, started]);
  // The box is disabled while Genie answers, which drops focus: give it back when the reply is done.
  // Not on touch screens (it would raise the keyboard after every reply) and not behind an open dialog.
  useEffect(() => {
    if (busy || document.querySelector('[role=dialog][aria-modal=true]') || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    box.current?.focus({ preventScroll: true });
  }, [started, busy]);

  // Back to the home screen with a fresh chat (the Home button, or the logo / Genie tab while here).
  const goHome = useCallback(() => {
    stream.current?.abort(); speakRef.current.stop();
    conv.current = undefined; sending.current = false;
    if (user?.id) kept.delete(user.id);
    transition(() => { setItems([]); setBusy(false); setInput(''); });
  }, [user?.id]);
  useEffect(() => { window.addEventListener('twiggy:home', goHome); return () => window.removeEventListener('twiggy:home', goHome); }, [goHome]);

  // Home: as the Ask Genie box scrolls away it docks into the header as a search pill. The
  // transition follows the scroll itself (--dock goes 0 → 1), so it is as smooth as the finger.
  useEffect(() => {
    setSlot(document.getElementById('tb-slot'));
    const land = landRef.current;
    const ask = askRef.current;
    const root = document.documentElement;
    const reset = () => { root.style.removeProperty('--dock'); document.body.classList.remove('ask-docked', 'ask-docking'); };
    if (started || !land || !ask) { reset(); return undefined; }
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = land.getBoundingClientRect().top;
      const p = Math.min(1, Math.max(0, (top + 96 - ask.getBoundingClientRect().bottom) / 96));
      root.style.setProperty('--dock', p.toFixed(3));
      document.body.classList.toggle('ask-docking', p > 0.01); // the pill exists only while docking
      document.body.classList.toggle('ask-docked', p > 0.5);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    land.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    update();
    return () => { land.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); if (frame) cancelAnimationFrame(frame); reset(); };
  }, [started]);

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
    if (!message || busy || sending.current) return; // the ref closes the gap before `busy` is set
    sending.current = true;
    speakRef.current.stop(); // a new message from you is the one thing that interrupts Genie
    const ctl = new AbortController(); // this reply's own handle: "Home" may replace stream.current meanwhile
    stream.current = ctl;
    const first = { id: nextId(), kind: 'user' as const, text: message };
    transition(() => { setInput(''); setBusy(true); setItems((xs) => [...xs, first]); });
    let botId: string | null = null;
    let reply = '';
    let shownDishes: Dish[] = [];
    try {
      await streamChat({ message, conversation_id: conv.current }, (e) => {
        if (!alive.current) return;
        switch (e.type) {
          case 'meta': conv.current = e.conversation_id; break;
          case 'text':
            reply += e.delta;
            if (!botId) { botId = nextId(); const id = botId; push({ id, kind: 'bot', text: e.delta, streaming: true }); }
            else patch(botId, (it) => (it.kind === 'bot' ? { ...it, text: it.text + e.delta } : it));
            break;
          case 'tool_start': botId = null; push({ id: e.id, kind: 'tool', name: e.name, summary: e.summary, args: e.args }); break;
          case 'tool_end': patch(e.id, (it) => (it.kind === 'tool' ? { ...it, result: e.summary, ms: e.ms, ok: e.ok, held: HELD.has(e.code ?? ''), found: e.found, foundTotal: e.found_total } : it)); break;
          case 'preview': push({ id: nextId(), kind: 'preview', preview: e.preview }); break;
          case 'order': setItems((xs) => [...xs.map((x) => (x.kind === 'preview' ? { ...x, closed: true } : x)), { id: nextId(), kind: 'order', order: e.order }]); notify(e.order); break;
          case 'dishes': shownDishes = e.dishes; push({ id: nextId(), kind: 'dishes', dishes: e.dishes }); break;
          case 'cart': void refresh(); break;
          case 'error': push({ id: nextId(), kind: 'notice', text: e.message }); break;
          default: break;
        }
      }, ctl.signal);
    } catch (e) {
      // Stopped on purpose (Home, or leaving the page): not an error to show.
      if (alive.current && !ctl.signal.aborted) push({ id: nextId(), kind: 'notice', text: errorMessage(e) });
    } finally {
      sending.current = false;
      voiceTurn.current = voiceTurn.current && !ctl.signal.aborted;
      if (ctl.signal.aborted) { void refresh(); return; } // nothing to finish or read aloud
      setItems((xs) => xs.map((x) => (x.kind === 'bot' && x.streaming ? { ...x, streaming: false } : x)));
      setBusy(false);
      void refresh();
      // Speech out, short: when voice replies are on, or the question was spoken.
      sending.current = false;
      // Read with the settings as they are NOW (voice switched on, or changed, while Genie was answering).
      if (alive.current && reply && (speakRef.current.on || voiceTurn.current)) speakRef.current.say(spokenReply(reply));
      voiceTurn.current = false;
    }
  }, [busy, refresh, notify, speak]);

  // Speech in: the voice sheet shows the words live; the message is sent when you stop.
  const sendRef = useRef(send);
  sendRef.current = send;
  const listen = useListen(useCallback((t: string) => { voiceTurn.current = true; void sendRef.current(t); }, []));
  listenState.current = listen.state;
  // Starting the mic silences Genie through the same path as Stop, so the "speaking" pill never sticks.
  const startListening = useCallback(() => { speakRef.current.stop(); listen.clearError(); listen.start(); }, [listen]);

  const review = useCallback(async () => {
    if (reviewing.current) return; // a double click makes one preview, not two
    reviewing.current = true;
    try {
      const preview = await api<Preview>('/orders/preview', { method: 'POST' });
      transition(() => push({ id: nextId(), kind: 'preview', preview }));
    } catch (e) {
      transition(() => push({ id: nextId(), kind: 'notice', text: errorMessage(e) }));
    } finally { reviewing.current = false; }
  }, []);

  // "Review order" in the cart panel lands here with ?review=1.
  useEffect(() => {
    if (params.get('review') !== '1') return;
    setParams({}, { replace: true });
    void review();
  }, [params, setParams, review]);

  // A status pushed by the server becomes a Genie message in the chat (G3).
  const onStatus = useCallback((order: Order) => {
    setItems((xs) => [...xs, { id: nextId(), kind: 'status', order }]);
    // queued: never cuts a reply being read; and not spoken into an open microphone
    if (speakRef.current.on && listenState.current === 'idle') speakRef.current.say(spokenReply(statusLine(order).text));
  }, []);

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
      <textarea id="ask" ref={box} rows={started ? 1 : 2} autoComplete="off" placeholder={started ? 'Reply to Genie…' : 'Ask Genie: “something spicy under ₹300, in 30 minutes”'} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={onKey} disabled={busy} />
      <div className="c2-row">
        {!started && user && (
          <span className="c2-hint"><Icon name="shield" />{DIET_LABELS[user.diet]}{user.allergens.length ? ` · no ${user.allergens.map((a) => ALLERGEN_LABELS[a as Allergen]?.toLowerCase() ?? a).join(', ')}` : ''}<span className="c2-more"> · checked on every order</span></span>
        )}
        {/* One round button: the mic while the box is empty, Send once there is text. */}
        {listen.supported && !input.trim() && !busy ? (
          <button className="iconbtn send mic-main" type="button" aria-label="Speak your order" title="Speak your order (English or Hinglish)" onClick={startListening}>
            <Icon name="mic" />
          </button>
        ) : (
          <button className="iconbtn send" type="submit" aria-label="Send" disabled={busy || !input.trim()}>{busy ? <span className="spinner light" aria-hidden="true" /> : <Icon name="send" />}</button>
        )}
      </div>
    </form>
  );

  const voiceBar = (speak.supported || listen.error) && (
    <div className={`voicebar${started ? '' : ' big'}`}>
      {listen.error ? <p className="vb-error" role="alert"><Icon name="mic" />{listen.error}</p> : !started && listen.supported ? <p className="vb-hint"><Icon name="mic" /><span className="vb-long">Tap the mic and say what you’re craving, in English or Hinglish</span><span className="vb-short">Tap the mic to speak</span></p> : <span />}
      {speak.speaking ? <SpeakingPill onStop={speak.stop} /> : speak.supported && (
        <VoiceReplies on={speak.on} setOn={speak.setOn} voices={speak.voices} voiceName={speak.voiceName} setVoiceName={speak.setVoiceName} onPreview={speak.say} compact={started} />
      )}
    </div>
  );

  return (
    <div className={`app genie${panelOpen ? ' cart-open' : ''}`}>
      {slot && !started && createPortal(
        <div className="ask-pill">
          <button type="button" className="ask-go" onClick={() => { landRef.current?.scrollTo({ top: 0, behavior: 'smooth' }); setTimeout(() => box.current?.focus({ preventScroll: true }), 420); }}>
            <Icon name="search" /><span>Ask Genie what you’re craving…</span>
          </button>
          {listen.supported && <button type="button" className="ask-mic" aria-label="Speak your order from the header" onClick={startListening}><Icon name="mic" /></button>}
        </div>,
        slot,
      )}
      {sheet && <DishSheet dish={sheet} onClose={() => setSheet(null)} onReview={() => { setSheet(null); void review(); }} />}
      <VoiceSheet state={listen.state} text={listen.text} onDone={listen.stop} onCancel={listen.cancel} />
      <TopBar />
      <main className={`gstage${started ? ' started' : ''}`} aria-label="Chat with Genie">
        {!started ? (
          <section className="landing home" ref={landRef}>
            <header className="home-hero">
              <div className="hh-main">
              <p className="hh-where"><Icon name="pin" />Delivering to <b>{user?.area}, {user?.city}</b></p>
              <h1 className="land-hello">{greeting()}, {user?.name.split(' ')[0]}. <em>What are you craving?</em></h1>
              <div className="ask-anchor" ref={askRef}>{composer}</div>
              {voiceBar}
              {user && (
                <div className="land-sugg" aria-label="Suggestions">
                  {weather && <button className="sugg-chip weather" type="button" disabled={busy} onClick={() => void send(weather.text)}><Icon name={weather.icon} />{weather.text}</button>}
                  {suggestionsFor(user, lastDish, (usual?.times ?? 0) >= 2).slice(0, weather ? 2 : 3).map((s) => (
                    <button key={s.text} className="sugg-chip" type="button" disabled={busy} onClick={() => void send(s.text)}><Icon name={s.icon} />{s.text}</button>
                  ))}
                </div>
              )}
              </div>
              {(() => {
                // A returning user sees their real usual; a new user sees a popular dish, labelled as such.
                const pick = usual ?? popular[0];
                if (!pick) return null;
                return (
                  <button type="button" className="hh-photo" disabled={busy} onClick={() => setSheet(pick)}>
                    <DishImage name={pick.name} src={pick.image_url} />
                    <span className="hh-tag">
                      {/* one order is not a habit yet: it is "your usual" from the second time */}
                      <small>{!usual ? 'Loved near you' : usual.times >= 2 ? `Your usual · ordered ${usual.times} times` : 'Your last order'}</small>
                      <b>{dishBaseName(pick.name)}</b>
                      <span>{pick.restaurant_name} · ₹{pick.price}</span>
                    </span>
                    <span className="hh-go">{usual ? 'Order again' : 'Order this'}<Icon name="send" /></span>
                  </button>
                );
              })()}
            </header>

            {user && (
              <section className="home-sec" aria-labelledby="h-crave">
                <h2 id="h-crave">Pick a craving</h2>
                <div className="crave-row">
                  {cravingsFor(user).map((c) => (
                    <button key={c.label} type="button" className="crave" disabled={busy} onClick={() => void send(c.ask)}>
                      <span className="crave-img"><DishImage name={c.photo} /></span>
                      <span>{c.label}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {popular.length > 0 && (
              <section className="home-sec" aria-labelledby="h-pop">
                <h2 id="h-pop">Popular near you</h2>
                <div className="pop-row">
                  {popular.map((d) => (
                    <button key={d.id} type="button" className="pop-tile" disabled={busy} onClick={() => setSheet(d)}>
                      <DishImage name={d.name} src={d.image_url} />
                      <span className="pop-txt"><b>{dishBaseName(d.name)}</b><span>{d.restaurant_name}</span><span className="pop-meta"><i>₹{d.price}</i><span><Icon name="clock" />{d.eta_minutes} min</span></span></span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {nearby.length > 0 && (
              <section className="home-sec" aria-labelledby="h-near">
                <div className="home-sec-head"><h2 id="h-near">Restaurants near you</h2><Link to="/restaurants" className="see-all">See all<Icon name="send" /></Link></div>
                <div className="near-row">
                  {nearby.map((r) => (
                    <Link key={r.id} to={`/restaurants/${r.id}`} className="near-card">
                      <span className="near-img"><DishImage name={r.top_dishes[0]?.name ?? r.name} src={r.cover_url} /><span className="near-eta"><Icon name="clock" />{r.eta_minutes} min</span></span>
                      <span className="near-txt"><b>{r.name}</b><span className="rating"><Icon name="star" />{r.rating.toFixed(1)}</span></span>
                      <span className="near-sub">{r.cuisine} · {r.matching_dish_count} dishes for you</span>
                    </Link>
                  ))}
                </div>
              </section>
            )}
            {cart && cart.item_count > 0 && <p className="land-cart">You have {cart.item_count} item{cart.item_count > 1 ? 's' : ''} in your cart. <button type="button" className="linkbtn" onClick={() => void review()}>Review order</button></p>}
          </section>
        ) : (
          <>
            <div className="log2" ref={log} aria-live="polite">
              <div className="log-inner">
                <button type="button" className="home-back" onClick={goHome}><Icon name="back" />Home · new chat</button>
                {groupSteps(items).map((it, idx, all) => {
                  if (Array.isArray(it)) {
                    // Genie's steps for this reply as one line; "active" while it is still working on them.
                    const last = idx === all.length - 1;
                    return <Steps key={it[0]!.id} steps={it} active={busy && last} />;
                  }
                  switch (it.kind) {
                    case 'user': return <div key={it.id} className="msg user enter"><p>{it.text}</p></div>;
                    case 'bot': return <div key={it.id} className="msg bot enter"><span className="bot-av" aria-hidden="true"><Mark size={20} /></span><p className="rich"><Rich text={it.text} />{it.streaming && <span className="caret" />}</p></div>;
                    case 'preview': return <PreviewCard key={it.id} preview={it.preview} closed={it.closed} onPlaced={placed} onRefresh={() => void review()} />;
                    case 'order': return <OrderChip key={it.id} initial={it.order} onStatus={onStatus} />;
                    case 'status': {
                      const line = statusLine(it.order);
                      return <div key={it.id} className={`msg bot status-msg s-${it.order.status.toLowerCase()} enter`} role="status"><span className="bot-av" aria-hidden="true"><Icon name={line.icon} /></span><p><b>{line.text}</b><button type="button" className="linkbtn" onClick={() => open(it.order)}>Track</button></p></div>;
                    }
                    case 'dishes': return <div key={it.id} className="dish-row enter" aria-label="Suggested dishes">{it.dishes.map((d) => <DishCard key={d.id} dish={d} />)}</div>;
                    default: return <div key={it.id} className="notice enter" role="alert">{it.text}</div>;
                  }
                })}
                {busy && !items.some((x) => x.kind === 'bot' && x.streaming) && items[items.length - 1]?.kind !== 'tool' && (
                  <Thinking />
                )}
              </div>
            </div>
            <div className="dock">{voiceBar}{composer}</div>
          </>
        )}
      </main>
    </div>
  );
}

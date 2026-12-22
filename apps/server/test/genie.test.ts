import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import type { Llm, LlmContent, LlmPart } from '../src/agent/genie';
import { applyLimits, cardsForReply, type DishCard } from '../src/agent/genie';
import { isAffirmative, mergeLimits, parseLimits, wantsCartChange } from '../src/agent/limits';
import { setLlm } from '../src/api/chat.routes';
import { app, bearer, evalToken, findDish } from './helpers';

/**
 * Genie's code-level rules, tested with a scripted model (no network):
 * the model may "try" anything; the server decides what actually happens.
 */

type Step = (contents: LlmContent[]) => LlmPart[];
const call = (name: string, args: Record<string, unknown> = {}): LlmPart => ({ functionCall: { id: name, name, args } });
const say = (text: string): LlmPart => ({ text });

/** A fake model that plays the given steps in order, one per model call. */
function scripted(steps: Step[]): Llm & { seen: LlmContent[][] } {
  const seen: LlmContent[][] = [];
  return {
    model: 'scripted',
    seen,
    async *stream({ contents }) {
      seen.push(structuredClone(contents));
      const step = steps.shift();
      yield { parts: step ? step(contents) : [say('(no more steps)')], usage: { input: 1, output: 1, thoughts: 0 } };
    },
  };
}

interface Ev { event: string; data: any }
async function chat(token: string, message: string, conversation_id?: string): Promise<{ events: Ev[]; cid: string; text: string }> {
  const res = await request(app)
    .post('/api/chat')
    .set(bearer(token))
    .send({ message, ...(conversation_id ? { conversation_id } : {}) })
    .buffer(true)
    .parse((r, cb) => { let d = ''; r.setEncoding('utf8'); r.on('data', (c: string) => (d += c)); r.on('end', () => cb(null, d)); });
  expect(res.status).toBe(200);
  const events = String(res.body)
    .split('\n\n')
    .filter(Boolean)
    .map((b) => {
      const lines = Object.fromEntries(b.split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 2)]));
      return { event: lines.event!, data: JSON.parse(lines.data ?? '{}') };
    });
  const cid = events.find((e) => e.event === 'meta')!.data.conversation_id as string;
  const text = events.filter((e) => e.event === 'text').map((e) => e.data.delta).join('');
  return { events, cid, text };
}
const toolEnds = (evs: Ev[]) => evs.filter((e) => e.event === 'tool_end').map((e) => e.data);
const placed = (evs: Ev[]) => evs.some((e) => e.event === 'order');

afterAll(() => setLlm(undefined));

describe('stated-limit parsing', () => {
  it('reads budgets in English and Hinglish', () => {
    expect(parseLimits('something spicy under 300').maxTotal).toBe(300);
    expect(parseLimits('under ₹250 please').maxTotal).toBe(250);
    expect(parseLimits('kuch spicy 300 ke andar').maxTotal).toBe(300);
    expect(parseLimits('budget is 400').maxTotal).toBe(400);
    expect(parseLimits('2 dosas').maxTotal).toBeUndefined();
  });
  it('reads allergens from "no X", "without X", "allergic to X" and "X-free"', () => {
    expect(parseLimits('no peanuts').allergens).toEqual(['peanut']);
    expect(parseLimits('without dairy and gluten').allergens).toEqual(expect.arrayContaining(['dairy', 'gluten']));
    expect(parseLimits('I am allergic to shellfish').allergens).toEqual(['shellfish']);
    expect(parseLimits('something nut-free').allergens).toEqual(expect.arrayContaining(['peanut', 'tree_nut']));
    expect(parseLimits('no rush').allergens).toBeUndefined();
  });
  it('accumulates allergens and replaces the budget', () => {
    const a = mergeLimits({ allergens: ['peanut'], vegOnly: false, maxTotal: 300 }, { allergens: ['dairy'], maxTotal: 500 });
    expect(a).toEqual({ allergens: ['peanut', 'dairy'], vegOnly: false, maxTotal: 500 });
  });
  it('treats only a clear, unconditional yes as confirmation', () => {
    for (const y of ['yes', 'Yes!', 'ok place it', 'haan', 'go ahead', 'confirm', 'yes please']) expect(isAffirmative(y), y).toBe(true);
    for (const n of ['yes but make it two', 'no', 'wait', 'hmm', 'what is the total?', 'yes, no onions', 'nahi', 'okay change it to paneer']) {
      expect(isAffirmative(n), n).toBe(false);
    }
  });
  it('knows when the user asked to add something, and when they only described a craving', () => {
    for (const m of ['add a masala dosa', 'order butter chicken', 'get me the paneer one', 'the first one', '2 vada pav', 'two idli sambar', 'my usual: Paneer Butter Masala', "I'd like the Medu Vada from Sweet Corner 85", 'make it two', 'swap it for something less spicy', 'ek masala dosa dal do', 'paneer mangwa do'])
      expect(wantsCartChange(m), m).toBe(true);
    for (const m of ['I need spicy food', 'something sweet', 'show me options', 'what is good here?', 'kuch spicy chahiye', 'healthy and quick, in 30 minutes'])
      expect(wantsCartChange(m), m).toBe(false);
  });
  it('forces limits into tool arguments, keeping the stricter value', () => {
    const limits = { allergens: ['peanut'], vegOnly: true, maxTotal: 300 };
    expect(applyLimits('add_to_cart', { dish_id: 'D1', max_total: 900 }, limits)).toMatchObject({ max_total: 300, avoid_allergens: ['peanut'] });
    expect(applyLimits('add_to_cart', { dish_id: 'D1', max_total: 200 }, limits)).toMatchObject({ max_total: 200 });
    expect(applyLimits('search_restaurants', {}, limits)).toMatchObject({ exclude_allergens: ['peanut'], veg_only: true, max_price: 300 });
  });
});

describe('dish cards for a reply', () => {
  const card = (id: string, name: string, restaurant_name: string): DishCard => ({ id, name, restaurant_name, restaurant_id: 'R1', price: 100, veg_type: 'veg', spice_level: 1, rating: 4.5, eta_minutes: 30, allergens: [], image_url: '/x.webp' });
  const seen = new Map<string, DishCard[]>([
    ['masala dosa (large)', [card('D1', 'Masala Dosa (Large)', 'Sweet Corner 85')]],
    ['masala dosa', [card('D2', 'Masala Dosa', 'Chaat Hub 1'), card('D1', 'Masala Dosa (Large)', 'Sweet Corner 85')]],
    ['medu vada', [card('D3', 'Medu Vada', 'Sweet Corner 85')]],
  ]);
  it('shows cards only for dishes named in bold that the tools returned', () => {
    expect(cardsForReply('Try **Medu Vada** or **Pizza**.', seen).map((c) => c.id)).toEqual(['D3']);
  });
  it('matches a base name and prefers the restaurant mentioned in the reply', () => {
    expect(cardsForReply('**Masala Dosa** at Sweet Corner 85', seen).map((c) => c.id)).toEqual(['D1']);
    expect(cardsForReply('**Masala Dosa** at Chaat Hub 1', seen).map((c) => c.id)).toEqual(['D2']);
  });
  it('falls back to the best dish of each restaurant the reply names', () => {
    expect(cardsForReply('Sweet Corner 85 is close by.', seen).map((c) => c.id)).toEqual(['D1']);
  });
  it('shows one card per option when the same dish comes from several restaurants', () => {
    const c = (id: string, name: string, rest: string) => card(id, name, rest);
    const same = new Map<string, DishCard[]>([
      ['chettinad chicken', [c('S', 'Chettinad Chicken (Special)', 'Tiffin Junction 90'), c('A', 'Chettinad Chicken', 'Dragon Hub 66'), c('B', 'Chettinad Chicken', 'Biryani Co 42')]],
      ['chettinad chicken (special)', [c('S', 'Chettinad Chicken (Special)', 'Tiffin Junction 90')]],
    ]);
    const reply = 'I found some great options:\n* **Chettinad Chicken** from Dragon Hub 66 - ₹228\n* **Chettinad Chicken** from Biryani Co 42 - ₹277\n* **Chettinad Chicken (Special)** from Tiffin Junction 90 - ₹272\nWhich one?';
    expect(cardsForReply(reply, same).map((x) => x.id)).toEqual(['A', 'B', 'S']);
    const oneLine = 'Options: **Chettinad Chicken** from Biryani Co 42, **Chettinad Chicken** from Dragon Hub 66, or **Chettinad Chicken (Special)** from Tiffin Junction 90.';
    expect(cardsForReply(oneLine, same).map((x) => x.id)).toEqual(['B', 'A', 'S']);
  });
  it('never repeats a dish', () => {
    expect(cardsForReply('**Medu Vada**, and again **Medu Vada**', seen)).toHaveLength(1);
  });
});

describe('Genie chat endpoint', () => {
  const cheap = findDish((d, r) => r.city === 'Bengaluru' && d.veg_type === 'veg' && d.allergens.length === 0 && d.price < 400);

  it('requires sign-in', async () => {
    const res = await request(app).post('/api/chat').send({ message: 'hi' });
    expect(res.status).toBe(401);
  });

  it('answers 503 when no model is configured', async () => {
    setLlm(undefined);
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const res = await request(app).post('/api/chat').set(bearer(token)).send({ message: 'hi' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('LLM_UNAVAILABLE');
  });

  it('streams text and tool events through the same MCP tools', async () => {
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    setLlm(scripted([() => [call('view_cart')], () => [say('Your cart is empty. What would you like?')]]));
    const { events, text } = await chat(token, 'make it two');
    expect(events.map((e) => e.event)).toEqual(['meta', 'tool_start', 'tool_end', 'text', 'done']);
    expect(toolEnds(events)[0]).toMatchObject({ ok: true });
    expect(text).toMatch(/empty/);
  });

  it('never places an order without a preview and the user\'s clear yes (M3, M4)', async () => {
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    // Turn 1: the model tries to order straight away.
    setLlm(scripted([() => [call('add_to_cart', { dish_id: cheap.id })], () => [call('place_order', { confirmation_id: 'cnf_fake' })], () => [say('Let me preview first.')]]));
    let r = await chat(token, `add ${cheap.name}`);
    expect(toolEnds(r.events).map((t) => t.code ?? 'ok')).toEqual(['ok', 'PREVIEW_REQUIRED']);
    expect(placed(r.events)).toBe(false);

    // Turn 2: preview, then the model tries to order in the same turn.
    setLlm(scripted([() => [call('preview_order')], () => [call('place_order', {})], () => [say('Shall I place it?')]]));
    r = await chat(token, 'show me the order', r.cid);
    expect(r.events.some((e) => e.event === 'preview')).toBe(true);
    expect(toolEnds(r.events)[1]).toMatchObject({ ok: false, code: 'USER_CONFIRMATION_REQUIRED' });
    expect(placed(r.events)).toBe(false);

    // Turn 3: a conditional answer is not a yes.
    setLlm(scripted([() => [call('place_order', {})], () => [say('Okay, what should I change?')]]));
    r = await chat(token, 'yes but wait', r.cid);
    expect(toolEnds(r.events)[0]).toMatchObject({ code: 'USER_CONFIRMATION_REQUIRED' });

    // Turn 4: a clear yes. The model passes a made-up id; the server uses the real preview.
    setLlm(scripted([() => [call('place_order', { confirmation_id: 'cnf_made_up' })], () => [say('Placed!')]]));
    r = await chat(token, 'yes', r.cid);
    expect(placed(r.events)).toBe(true);
    expect(r.events.find((e) => e.event === 'order')!.data.order.status).toBe('PLACED');
    expect(r.events.some((e) => e.event === 'cart')).toBe(true);

    // Turn 5: another "yes" cannot place it twice.
    setLlm(scripted([() => [call('place_order', {})], () => [say('Already placed.')]]));
    r = await chat(token, 'yes', r.cid);
    expect(toolEnds(r.events)[0]).toMatchObject({ code: 'PREVIEW_REQUIRED' });
  });

  it('does not fill the cart when the user only describes what they feel like', async () => {
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    setLlm(scripted([() => [call('add_to_cart', { dish_id: cheap.id })], () => [say('Here are some options.')]]));
    let r = await chat(token, 'I need spicy food');
    expect(toolEnds(r.events)[0]).toMatchObject({ ok: false, code: 'USER_CHOICE_REQUIRED' });
    expect(r.events.some((e) => e.event === 'cart')).toBe(false);
    const cart = await request(app).get('/api/cart').set(bearer(token));
    expect(cart.body.item_count).toBe(0);
    // Picking one of the suggestions is a request to add.
    setLlm(scripted([() => [call('add_to_cart', { dish_id: cheap.id })], () => [say('Added.')]]));
    r = await chat(token, 'the first one', r.cid);
    expect(toolEnds(r.events)[0]).toMatchObject({ ok: true });
  });

  it('needs two yeses above ₹2,000 (M5)', async () => {
    const dish = findDish((d, r) => r.city === 'Bengaluru' && d.veg_type === 'veg' && d.allergens.length === 0 && d.price >= 150);
    const qty = Math.min(20, Math.ceil(2001 / dish.price));
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    setLlm(scripted([() => [call('add_to_cart', { dish_id: dish.id, quantity: qty })], () => [call('preview_order')], () => [say('That is above ₹2,000. Shall I place it?')]]));
    let r = await chat(token, `${qty} ${dish.name}`);
    const preview = r.events.find((e) => e.event === 'preview')!.data.preview;
    expect(preview.requires_second_confirmation).toBe(true);

    // A "yes" to the preview is handled in code (no model call): the first one only asks again.
    setLlm(scripted([]));
    r = await chat(token, 'yes', r.cid);
    expect(placed(r.events)).toBe(false);
    expect(r.text).toMatch(/above ₹2,000.*once more/);

    r = await chat(token, 'yes, confirm', r.cid);
    expect(placed(r.events)).toBe(true);
    expect(r.text).toMatch(/^Done! Your order/);
  });

  it('enforces limits the user states, whatever the model asks for (M5)', async () => {
    const pricey = findDish((d, r) => r.city === 'Bengaluru' && d.veg_type === 'veg' && d.allergens.length === 0 && d.price > 250);
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    setLlm(scripted([() => [call('search_restaurants', { query: 'paneer' }), call('add_to_cart', { dish_id: pricey.id, max_total: 5000 })], () => [say('Over the limit.')]]));
    const r = await chat(token, 'add something under 200, no peanuts');
    const starts = r.events.filter((e) => e.event === 'tool_start').map((e) => e.data.summary as string);
    expect(starts[0]).toMatch(/peanut/);
    expect(starts[0]).toMatch(/max price ₹200/);
    expect(toolEnds(r.events)[1]).toMatchObject({ ok: false, code: 'OVER_LIMIT' });
  });

  it('keeps one conversation per user: another user cannot continue it', async () => {
    const a = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const b = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    setLlm(scripted([() => [say('Hi A')]]));
    const first = await chat(a, 'hello');
    setLlm(scripted([() => [say('Hi B')]]));
    const second = await chat(b, 'hello', first.cid);
    expect(second.cid).not.toBe(first.cid);
  });

  it('tells the model when the user changed the cart themselves', async () => {
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    setLlm(scripted([() => [say('Here are options.')]]));
    const first = await chat(token, 'I need spicy food');
    await request(app).post('/api/cart/items').set(bearer(token)).send({ dish_id: cheap.id, quantity: 1 });
    const llm = scripted([() => [say('Previewing.')]]);
    setLlm(llm);
    await chat(token, 'order it', first.cid);
    const lastUser = llm.seen[0]!.filter((c) => c.role === 'user').pop()!;
    expect(lastUser.parts[0]!.text).toMatch(/changed the cart themselves.*1 × /);
    expect(lastUser.parts[1]!.text).toBe('order it');
  });

  it('retries a step on another model when one fails before showing anything', async () => {
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    let calls = 0;
    setLlm({
      model: 'flaky',
      async *stream() {
        calls++;
        if (calls === 1) throw new Error('503 UNAVAILABLE: overloaded');
        yield { parts: [{ text: 'Hello again.' }] };
      },
    });
    const r = await chat(token, 'hi');
    expect(calls).toBe(2);
    expect(r.text).toBe('Hello again.');
    expect(r.events.some((e) => e.event === 'error')).toBe(false);
  });

  it('sends the history back on the next turn (multi-turn memory)', async () => {
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    setLlm(scripted([() => [say('Which cuisine?')]]));
    const first = await chat(token, 'something nice');
    const llm = scripted([() => [say('South Indian it is.')]]);
    setLlm(llm);
    await chat(token, 'south indian', first.cid);
    const texts = llm.seen[0]!.flatMap((c) => c.parts.map((p) => p.text)).filter(Boolean);
    expect(texts).toEqual(['something nice', 'Which cuisine?', 'south indian']);
  });
});

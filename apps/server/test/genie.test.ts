import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import type { Llm, LlmContent, LlmPart } from '../src/agent/genie';
import { applyLimits, cardsForReply, unknownNames, type DishCard } from '../src/agent/genie';
import { isAffirmative, isHinglish, mergeLimits, pickFromShown, requestedQuantity, smallTalk, parseLimits, uncheckedAllergies, wantsCartChange } from '../src/agent/limits';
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
function scripted(steps: Step[]): Llm & { seen: LlmContent[][]; systems: string[]; forced: boolean[] } {
  const seen: LlmContent[][] = [];
  const systems: string[] = [];
  const forced: boolean[] = [];
  return {
    model: 'scripted',
    seen,
    systems,
    forced,
    async *stream({ contents, system, forceTool }) {
      seen.push(structuredClone(contents));
      systems.push(system);
      forced.push(Boolean(forceTool));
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

describe('the order gate (found by code review)', () => {
  it('a yes cannot place an order whose preview the user has not seen yet', async () => {
    // The user says yes to a suggestion; the model tries to add, preview AND place in that same turn.
    const dish = findDish((d, r) => r.city === 'Bengaluru' && r.is_open && d.veg_type === 'veg' && d.price < 400);
    const llm = scripted([
      () => [call('add_to_cart', { dish_id: dish.id, quantity: 1 })],
      () => [call('preview_order')],
      () => [call('place_order')],
      () => [say('Here is your preview. Shall I place it?')],
    ]);
    setLlm(llm);
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const r = await chat(token, 'yes, add it');
    expect(placed(r.events)).toBe(false);
    expect(toolEnds(r.events).at(-1)).toMatchObject({ ok: false, code: 'USER_CONFIRMATION_REQUIRED' });
    expect((await request(app).get('/api/orders').set(bearer(token))).body.orders).toHaveLength(0);
    // the next turn's plain yes places it
    const yes = await chat(token, 'yes', r.cid);
    expect(placed(yes.events)).toBe(true);
  });

  it('a yes to a different question does not place the order (second review)', async () => {
    const dish = findDish((d, r) => r.city === 'Bengaluru' && r.is_open && d.veg_type === 'veg' && d.price < 400);
    const llm = scripted([
      () => [call('add_to_cart', { dish_id: dish.id, quantity: 1 })],
      () => [call('preview_order')],
      () => [say('Shall I place it?')],
      () => [say('That dessert is from another restaurant. Shall I replace your cart?')], // a different question
      () => [call('place_order')],                                                     // "yes" to THAT question
      () => [call('preview_order')],
      () => [say('Here is your order again. Shall I place it?')],
    ]);
    setLlm(llm);
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const first = await chat(token, `add ${dish.name}`);
    await chat(token, 'what desserts do they have nearby', first.cid);
    const yes = await chat(token, 'yes', first.cid);
    expect(placed(yes.events)).toBe(false);
    expect(toolEnds(yes.events)[0]).toMatchObject({ ok: false, code: 'USER_CONFIRMATION_REQUIRED' });
    expect((await request(app).get('/api/orders').set(bearer(token))).body.orders).toHaveLength(0);
    // a yes straight after the fresh preview does place it
    const again = await chat(token, 'yes', first.cid);
    expect(placed(again.events)).toBe(true);
  });

  it('"ok bye" and "ok remove it" after a preview do not place the order', async () => {
    const dish = findDish((d, r) => r.city === 'Bengaluru' && r.is_open && d.veg_type === 'veg' && d.price < 400);
    const llm = scripted([
      () => [call('add_to_cart', { dish_id: dish.id, quantity: 1 })],
      () => [call('preview_order')],
      () => [say('Shall I place it?')],
      () => [call('place_order')],            // the model wrongly tries on "ok bye"
      () => [say('Okay, bye!')],
      () => [call('place_order')],            // and again on "ok remove it"
      () => [say('What should I remove?')],
    ]);
    setLlm(llm);
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const first = await chat(token, `add ${dish.name}`);
    for (const msg of ['ok bye', 'ok remove it']) {
      const r = await chat(token, msg, first.cid);
      expect(placed(r.events), msg).toBe(false);
    }
    expect((await request(app).get('/api/orders').set(bearer(token))).body.orders).toHaveLength(0);
  });

  it('cancelling an order or emptying the cart needs the user to ask', async () => {
    const dish = findDish((d, r) => r.city === 'Bengaluru' && r.is_open && d.veg_type === 'veg' && d.price < 400);
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    await request(app).post('/api/cart/items').set(bearer(token)).send({ dish_id: dish.id, quantity: 1 });
    const llm = scripted([() => [call('clear_cart')], () => [say('Here are some ideas.')]]);
    setLlm(llm);
    const r = await chat(token, 'show me something spicy');
    expect(toolEnds(r.events)[0]).toMatchObject({ ok: false, code: 'USER_CHOICE_REQUIRED' });
    expect((await request(app).get('/api/cart').set(bearer(token))).body.item_count).toBe(1);
  });
});

describe('grounding: replies name only what the tools returned', () => {
  it('if Genie invents a dish again after the retry, the reply is written from real results instead', async () => {
    const llm = scripted([
      () => [call('search_restaurants', { query: 'paneer' })],
      () => [say('Try **Chicken Fried Rice**!')],
      () => [call('search_restaurants', { query: 'rice' })],
      () => [say('Then **Chicken Fried Rice** it is!')], // invented again
    ]);
    setLlm(llm);
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const r = await chat(token, 'egg fried rice please');
    expect(r.text).not.toContain('Chicken Fried Rice');
    expect(r.text).toMatch(/^I couldn't find exactly that\. Here's what I found: \*\*/);
    expect(r.events.some((e) => e.event === 'dishes')).toBe(true); // real dishes, shown as cards
  });

  it('holds back a reply naming an unknown dish and makes Genie search and answer again', async () => {
    let real = '';
    const llm = scripted([
      () => [call('search_restaurants', { query: 'prawn' })],
      () => [say('Prawns are out, but try **Chicken Chettinad**!')], // never returned by a tool
      (contents) => {
        const last = contents.at(-1)!;
        expect(JSON.stringify(last)).toContain('Chicken Chettinad'); // Genie is told why
        return [call('search_restaurants', { query: 'paneer' })];
      },
      (contents) => {
        const res = contents.at(-1)!.parts[0]!.functionResponse!.response as any;
        real = res.results[0].top_dishes[0].name;
        return [say(`How about **${real}**?`)];
      },
    ]);
    setLlm(llm);
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const r = await chat(token, 'I want prawn curry');
    expect(r.text).not.toContain('Chicken Chettinad');
    expect(r.text).toBe(`How about **${real}**?`);
    expect(llm.forced[2]).toBe(true); // the retry must use a tool
  });
});

describe('instant replies: no model call', () => {
  it('keeps the quantity the user asked for when they pick a substitute', async () => {
    const llm = scripted([
      () => [call('search_restaurants', { query: 'paneer' })],
      (contents) => {
        const res = contents.at(-1)!.parts[0]!.functionResponse!.response as any;
        return [say(`No exact match. Try **${res.results[0].top_dishes[0].name}**?`)];
      },
    ]);
    setLlm(llm);
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const first = await chat(token, 'order 10 paneer biryanis for the office');
    const pick = await chat(token, 'the first one please', first.cid);
    expect(pick.text).toMatch(/^Added 10 × /);
    const cart = await request(app).get('/api/cart').set(bearer(token));
    expect(cart.body.items[0].quantity).toBe(10);
  });

  it('answers a greeting instantly, personally, without the model', async () => {
    const llm = scripted([]);
    setLlm(llm);
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const r = await chat(token, 'hi');
    expect(llm.seen.length).toBe(0);
    expect(r.text).toMatch(/^Hi .+! What are you in the mood for\?/);
    expect((await chat(token, 'namaste')).text).toMatch(/^Namaste/);
  });

  it('adds the card the user picks and previews it instantly; yes places it', async () => {
    let shown: { id: string; name: string } | undefined;
    const llm = scripted([
      () => [call('search_restaurants', { query: 'paneer' })],
      (contents) => {
        const res = contents.at(-1)!.parts[0]!.functionResponse!.response as any;
        shown = res.results[0].top_dishes[0];
        return [say(`Try **${shown!.name}** from ${res.results[0].name}. Want it?`)];
      },
    ]);
    setLlm(llm);
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 2000 });
    const first = await chat(token, 'something with paneer');
    expect(first.events.some((e) => e.event === 'dishes')).toBe(true);
    const calls = llm.seen.length;

    const pick = await chat(token, 'the first one please', first.cid);
    expect(llm.seen.length).toBe(calls); // no model call
    expect(toolEnds(pick.events).map((t) => t.ok)).toEqual([true, true]); // add_to_cart, preview_order
    expect(pick.events.some((e) => e.event === 'preview')).toBe(true);
    expect(pick.text).toContain(`1 × **${shown!.name}**`);
    expect(pick.text).toMatch(/Shall I place it\?$/);
    const cart = await request(app).get('/api/cart').set(bearer(token));
    expect(cart.body.items[0].dish_id).toBe(shown!.id);

    const yes = await chat(token, 'yes', first.cid);
    expect(placed(yes.events)).toBe(true);
    expect(llm.seen.length).toBe(calls);
  });
});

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
  it('recognises small talk, and nothing more, for instant replies', () => {
    expect(smallTalk('hi')).toBe('greet');
    expect(smallTalk('Hello!')).toBe('greet');
    expect(smallTalk('namaste')).toBe('greet');
    expect(smallTalk('thanks a lot')).toBe('thanks');
    expect(smallTalk('shukriya')).toBe('thanks');
    expect(smallTalk('what can you do?')).toBe('help');
    for (const n of ['hi, something spicy', 'hello I want biryani', 'thanks, now add a naan', 'yes']) expect(smallTalk(n), n).toBeNull();
  });

  it('recognises a pick from the dish cards on screen', () => {
    expect(pickFromShown('the first one please', 3)).toMatchObject({ index: 0, quantity: 1 });
    expect(pickFromShown('pehla wala daal do', 3)).toMatchObject({ index: 0, quantity: 1 });
    expect(pickFromShown('add 2 of the second', 3)).toMatchObject({ index: 1, quantity: 2 });
    expect(pickFromShown('option 3', 3)).toMatchObject({ index: 2, quantity: 1 });
    expect(pickFromShown('#2 please', 3)).toMatchObject({ index: 1, quantity: 1 });
    expect(pickFromShown("I'll take the second one", 3)).toMatchObject({ index: 1, quantity: 1 });
    // found by code review: a sentence that only mentions an ordinal, or a bare number, is not a pick
    for (const n of ['3', '2', 'the first one was too spicy', 'is the second one spicy', 'tell me about the first one', 'first tell me the price', 'last time I ordered biryani', 'same as last time', 'not the second', 'the first one and a naan']) expect(pickFromShown(n, 3), n).toBeNull();
    expect(pickFromShown('the last one', 4)).toMatchObject({ index: 3, quantity: 1 });
    // anything more goes to the model
    for (const n of ['the first one but less spicy', 'is the first one spicy?', 'show me other options', 'not the first one', 'fourth', 'top rated']) expect(pickFromShown(n, 3), n).toBeNull();
  });

  it('reads a quantity said before the dish, not prices, times or people', () => {
    expect(requestedQuantity('order 10 paneer biryanis for the office')).toBe(10);
    expect(requestedQuantity('get me two masala dosas')).toBe(2);
    for (const n of ['something spicy under 300', 'arrives in 30 minutes', 'dinner for 4 people', 'a dosa', 'budget 500 rupees']) expect(requestedQuantity(n), n).toBeUndefined();
  });

  it('finds bold names that did not come from the tools', () => {
    const known = new Set(['paneer butter masala (combo)', 'paneer butter masala', 'coastal kitchen 113']);
    expect(unknownNames('Try **Paneer Butter Masala** from **Coastal Kitchen 113**', known)).toEqual([]);
    expect(unknownNames('Try **Paneer Butter Masala (Combo)** or **1 × Paneer Butter Masala**', known)).toEqual([]);
    expect(unknownNames('How about **Chicken Chettinad** or **Meghana Foods**?', known)).toEqual(['Chicken Chettinad', 'Meghana Foods']);
    expect(unknownNames("I couldn't find **Spice House 7**", known, 'order from Spice House 7')).toEqual([]);
  });

  it('a yes must be the whole message, however it starts (found by code review)', () => {
    // each of these used to place the order because it starts with a yes-word
    for (const n of ['ok bye', 'ok never mind', 'ok remove the naan', 'ok how long will it take', 'ok nope', 'haan ek minute', "yes if it's under 300", 'ok the second one', 'yes and add a coke', 'ok cancel it', 'sure, what is the total', 'ok later', 'yes?', 'ok stop', 'okay forget it']) {
      expect(isAffirmative(n), n).toBe(false);
    }
    for (const y of ['yes', 'ok', 'okay', 'yes please', 'ok thanks', 'yes, place it', 'sure go ahead', 'ok place the order', 'haan ji', 'theek hai', 'yes yes', 'Perfect, do it!', 'ok genie place it', 'alright']) {
      expect(isAffirmative(y), y).toBe(true);
    }
  });

  it('second review: yes, allergen lists and picks, neither too loose nor too strict', () => {
    // not a yes
    for (const n of ['ji', 'thanks ji', 'good ji', 'ha ha', 'ha ha nice', 'done', 'perfect', 'karo', 'chalo', 'great', 'k k', 'ok no', 'ji nahi', 'go ahead and cancel', 'yes\ncancel that', 'place it tomorrow', 'haan nahi']) expect(isAffirmative(n), JSON.stringify(n)).toBe(false);
    // natural yeses
    for (const y of ['confirm the order', 'confirm order', 'yes confirm the order', 'yes 👍', 'ok 🙂', 'yes :)', 'yes sir', 'yes do that', 'sure thing', 'go ahead and order', "yes I'm sure", 'haan ji', 'ji haan', 'done, place it', 'perfect yes']) expect(isAffirmative(y), y).toBe(true);
    // allergen lists
    expect(parseLimits('no peanuts please and no dairy').allergens).toEqual(['dairy', 'peanut']);
    expect(parseLimits('no peanuts and I am allergic to eggs').allergens).toEqual(['peanut', 'egg']);
    expect(parseLimits('allergic to all nuts').allergens).toEqual(['peanut', 'tree_nut']);
    expect(parseLimits('allergic to both peanuts and eggs').allergens).toEqual(['peanut', 'egg']);
    expect(parseLimits('avoid anything with peanuts').allergens).toEqual(['peanut']);
    expect(parseLimits('no peanuts, tree nuts, dairy, eggs, gluten, soy or shellfish').allergens).toHaveLength(7);
    expect(parseLimits('no thanks, I am fine with egg').allergens).toBeUndefined();
    expect(parseLimits('no I am having egg biryani today').allergens).toBeUndefined();
    // picks
    for (const n of ['one second', 'one second please', 'ek second', 'do the first one', 'ok do the first', 'no, 2']) expect(pickFromShown(n, 3), n).toBeNull();
    expect(pickFromShown('add 2 of the second', 3)).toMatchObject({ index: 1, quantity: 2, explicit: true });
    expect(pickFromShown('no. 2', 3)).toMatchObject({ index: 1 });
    // ordering phrased as a question is still an order
    for (const y of ['can I order a masala dosa', 'order the paneer tikka, how long will it take', 'where is my order? repeat it']) expect(wantsCartChange(y), y).toBe(true);
    for (const q of ['where is my order', 'what can I order under 200', 'track my order']) expect(wantsCartChange(q), q).toBe(false);
    // bold labels vs invented dishes
    const known = new Set(['paneer butter masala']);
    expect(unknownNames('**Total ₹228** for **Paneer Butter Masala**. **Order placed!** **Note:** enjoy', known)).toEqual([]);
    expect(unknownNames('Try **Chicken Chettinad:** spicy, or **Malabar Fish Curry (₹320)**, **Veg Manchurian**, **Spicy Chicken Wings**', known)).toEqual(['Chicken Chettinad:', 'Malabar Fish Curry (₹320)', 'Veg Manchurian', 'Spicy Chicken Wings']);
  });

  it('reads budgets, allergens and quantities only where they are meant (found by code review)', () => {
    expect(parseLimits('something within 60 minutes').maxTotal).toBeUndefined();
    expect(parseLimits('under 90 minutes please').maxTotal).toBeUndefined();
    expect(parseLimits('under 300 in 30 minutes').maxTotal).toBe(300);
    expect(parseLimits('budget 450').maxTotal).toBe(450);
    expect(parseLimits('no I want butter chicken').allergens).toBeUndefined();
    expect(parseLimits('I have no idea, maybe egg biryani').allergens).toBeUndefined();
    expect(parseLimits('no peanuts or dairy please').allergens).toEqual(['dairy', 'peanut']);
    expect(parseLimits('without tree nuts').allergens).toEqual(['tree_nut']);
    expect(parseLimits('allergic to shellfish and eggs').allergens).toEqual(['egg', 'shellfish']);
    for (const n of ['suggest 3 spicy dishes', 'show me 2 options', 'top 5 biryanis', 'deliver by 9 please', 'give me 3 good options']) expect(requestedQuantity(n), n).toBeUndefined();
    expect(requestedQuantity('order 10 paneer biryanis for the office')).toBe(10);
    expect(requestedQuantity('2 masala dosas please')).toBe(2);
    for (const q of ['where is my order', 'what can I order under 200', 'track my order', 'how long will my order take']) expect(wantsCartChange(q), q).toBe(false);
    for (const y of ['add a masala dosa', 'order 2 vada pav', 'get me the paneer one']) expect(wantsCartChange(y), y).toBe(true);
  });

  it('notices Hinglish, to answer in the same language', () => {
    for (const h of ['bas itna hi, order kar do', 'haan', 'kuch spicy chahiye 300 ke andar', 'order kar do']) expect(isHinglish(h), h).toBe(true);
    for (const e of ['yes', 'place it', 'ok go ahead', 'something spicy under 300 please', 'is there a dal makhani?']) expect(isHinglish(e), e).toBe(false);
  });

  it('treats only a clear, unconditional yes as confirmation', () => {
    for (const y of ['yes', 'Yes!', 'ok place it', 'haan', 'go ahead', 'confirm', 'yes please']) expect(isAffirmative(y), y).toBe(true);
    // Hinglish, and a "that's all" lead-in before the yes
    for (const y of ['bas itna hi, order kar do', 'order kar do', 'place kar dijiye', 'confirm kar do', "that's all, place it", 'haan ji, kar do']) expect(isAffirmative(y), y).toBe(true);
    for (const n of ['thanks', 'bas', 'bas itna hi', 'order mat karo', 'add one more naan, then order kar do later']) expect(isAffirmative(n), n).toBe(false);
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
  it('spots allergies the menus cannot check, and only those', () => {
    expect(uncheckedAllergies("I'm allergic to sesame")).toEqual(['sesame']);
    expect(uncheckedAllergies('I have a mustard allergy, show me dosa')).toEqual(['mustard']);
    expect(uncheckedAllergies('allergic to sesame and mushrooms, something spicy')).toEqual(['sesame', 'mushrooms']);
    // the list ends where the question begins
    expect(uncheckedAllergies('I am allergic to sesame, what do you suggest for dinner under 400?')).toEqual(['sesame']);
    expect(uncheckedAllergies('allergic to mustard and sesame, can you show me something light')).toEqual(['mustard', 'sesame']);
    expect(uncheckedAllergies("I can't eat mushrooms. Which biryani is good?")).toEqual(['mushrooms']);
    expect(uncheckedAllergies('lactose intolerance')).toEqual([]);
    expect(uncheckedAllergies('I am allergic to peanuts and shellfish')).toEqual([]);
    expect(uncheckedAllergies('allergic to nuts')).toEqual([]);
    expect(uncheckedAllergies('something spicy under 300')).toEqual([]);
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
  it('still finds the card when the model misspells a dish slightly', () => {
    expect(cardsForReply('Try **Medu Vadda** today.', seen).map((c) => c.id)).toEqual(['D3']);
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

    // Turn 4: a yes after that exchange may be answering "what should I change?", not the order:
    // it is not placed; Genie has to show the order again first.
    setLlm(scripted([() => [call('place_order', { confirmation_id: 'cnf_made_up' })], () => [call('preview_order')], () => [say('Here it is again. Shall I place it?')]]));
    r = await chat(token, 'yes', r.cid);
    expect(toolEnds(r.events)[0]).toMatchObject({ ok: false, code: 'USER_CONFIRMATION_REQUIRED' });
    expect(placed(r.events)).toBe(false);

    // Turn 5: a clear yes straight after the preview. The model passes a made-up id; the server uses the real preview.
    setLlm(scripted([() => [call('place_order', { confirmation_id: 'cnf_made_up' })], () => [say('Placed!')]]));
    r = await chat(token, 'yes', r.cid);
    expect(placed(r.events)).toBe(true);
    expect(r.events.find((e) => e.event === 'order')!.data.order.status).toBe('PLACED');
    expect(r.events.some((e) => e.event === 'cart')).toBe(true);

    // Turn 6: another "yes" cannot place it twice.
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
    const r = await chat(token, 'something nice to eat');
    expect(calls).toBe(2);
    expect(r.text).toBe('Hello again.');
    expect(r.events.some((e) => e.event === 'error')).toBe(false);
  });

  it('tells Genie the usual order from past orders (G2)', async () => {
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    let llm = scripted([() => [say('What would you like?')]]);
    setLlm(llm);
    await chat(token, 'something nice to eat');
    expect(llm.systems[0]).toMatch(/Usual order \(from past orders\): none yet/);
    await request(app).post('/api/cart/items').set(bearer(token)).send({ dish_id: cheap.id, quantity: 2 });
    const preview = await request(app).post('/api/orders/preview').set(bearer(token));
    const placed = await request(app).post('/api/orders').set(bearer(token)).send({ confirmation_id: preview.body.confirmation_id });
    expect(placed.status).toBe(201);
    llm = scripted([() => [say('Your usual it is.')]]);
    setLlm(llm);
    await chat(token, 'my usual please');
    expect(llm.systems[0]).toContain(`${cheap.name} (dish ${cheap.id})`);
    expect(llm.systems[0]).toContain('ordered 2 times');
  });

  it('warns once, in code, about an allergy the menus cannot check', async () => {
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const llm = scripted([() => [say('Here are some options.')], () => [say('Sure.')]]);
    setLlm(llm);
    const first = await chat(token, "I'm allergic to sesame, show me dosa");
    expect(first.text).toMatch(/^Please note: I can't check for sesame\./);
    expect(first.text).toContain('confirm with the restaurant');
    expect(llm.systems[0]).toContain("can't check: sesame");
    const again = await chat(token, 'remember I am allergic to sesame', first.cid);
    expect(again.text).not.toMatch(/can't check/);
  });

  it('makes the model look (call a tool) on the first step of every reply, then lets it answer', async () => {
    const token = await evalToken({ diet: 'nonveg', allergens: ['shellfish'], city: 'Chennai', budget: 500 });
    const llm = scripted([() => [call('search_restaurants', { query: 'curry' })], () => [say('I can not add prawns; here are safe curries.')]]);
    setLlm(llm);
    await chat(token, 'I want prawn curry');
    expect(llm.forced).toEqual([true, false]);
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

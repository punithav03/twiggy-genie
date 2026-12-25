import type { Catalog } from './catalog';

/**
 * Typo-tolerant query understanding for search and menus.
 *
 * Each query word is matched against the real catalogue vocabulary (dish,
 * cuisine and restaurant-name words):
 *   1. exact word                      "paneer"   -> paneer
 *   2. known synonym (Hindi/regional)  "murgh"    -> chicken
 *   3. filler or diet word, ignored    "something", "spicy", "lunch", "jain", "gluten free"
 *   4. closest word by edit distance   "paner"    -> paneer, "biriyani" -> biryani
 *   5. unique prefix                   "biry"     -> biryani
 * Unknown words are kept, so a search for food we do not sell honestly finds nothing.
 * Meaning-level requests ("something cheesy") are handled by the agent, which
 * turns them into concrete searches.
 */

const SYNONYMS: Record<string, string> = {
  murgh: 'chicken', murg: 'chicken', kozhi: 'chicken',
  gosht: 'mutton', meat: 'mutton', lamb: 'mutton', goat: 'mutton',
  machli: 'fish', macchi: 'fish', machhi: 'fish', meen: 'fish',
  jhinga: 'prawn', shrimp: 'prawn', shrimps: 'prawn', prawns: 'prawn',
  crabs: 'crab', anda: 'egg', eggs: 'egg', ande: 'egg',
  chawal: 'rice', chaawal: 'rice', pulao: 'rice',
  chana: 'chole', chhole: 'chole', chickpea: 'chole', chickpeas: 'chole',
  golgappa: 'puri', golgappe: 'puri', phuchka: 'puri', puchka: 'puri',
  szechuan: 'schezwan', sichuan: 'schezwan', schezuan: 'schezwan',
  noodle: 'noodles', chowmein: 'noodles', parotta: 'paratha', parantha: 'paratha',
  potato: 'aloo', potatoes: 'aloo', lentil: 'dal', lentils: 'dal', daal: 'dal', dhal: 'dal',
  cottage: 'paneer', wrap: 'roll', frankie: 'roll', sweet: 'desserts', sweets: 'desserts',
  dessert: 'desserts', mithai: 'desserts', vegetable: 'veg', vegetables: 'veg', veggie: 'veg',
  wada: 'vada', vadai: 'vada', dosai: 'dosa', idly: 'idli', sambhar: 'sambar',
};

/** Words that describe a wish rather than a dish. Ignored for matching (filters cover spice, price, time). */
const FILLER = new Set([
  'a', 'an', 'the', 'and', 'or', 'with', 'without', 'for', 'of', 'in', 'on', 'to', 'from', 'me', 'my', 'i', 'some',
  'something', 'anything', 'food', 'dish', 'dishes', 'meal', 'order', 'want', 'get', 'please', 'nice', 'good',
  'tasty', 'yummy', 'best', 'cheap', 'quick', 'fast', 'light', 'heavy', 'hot', 'spicy', 'mild', 'less', 'more',
  'under', 'below', 'near', 'lunch', 'dinner', 'breakfast', 'snack', 'snacks', 'today', 'now', 'kuch', 'chahiye',
  'khana', 'aur', 'ke', 'ka', 'ki', 'andar', 'wala', 'wali',
]);

/**
 * Diet and allergy words describe constraints, not dishes: no dish is called "Jain" or "gluten".
 * The profile and the exclude_allergens / veg_only filters already apply them, so as query words
 * they would only hide everything. ("veg" and "egg" stay: they are in real dish names.)
 * Found by the evals: "jain food, gluten free" searched for a dish named "jain" and found 0.
 */
const DIET_WORDS = new Set([
  'jain', 'vegetarian', 'vegan', 'eggetarian', 'nonveg', 'non', 'pure', 'satvik', 'sattvic',
  'gluten', 'dairy', 'nut', 'nuts', 'peanut', 'peanuts', 'soy', 'soya', 'shellfish', 'lactose',
  'free', 'allergy', 'allergic', 'allergen', 'allergens', 'friendly', 'safe',
]);

export interface QueryInterpretation {
  original: string;
  used: string;
  corrections: Array<{ from: string; to: string }>;
  ignored: string[];
}

interface Vocabulary {
  words: Set<string>;
  frequency: Map<string, number>;
}

const vocabCache = new WeakMap<Catalog, Vocabulary>();

const tokenize = (text: string) => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];

function vocabulary(catalog: Catalog): Vocabulary {
  const cached = vocabCache.get(catalog);
  if (cached) return cached;
  const frequency = new Map<string, number>();
  const add = (text: string) => {
    for (const t of tokenize(text)) if (t.length > 1 && !/^\d+$/.test(t)) frequency.set(t, (frequency.get(t) ?? 0) + 1);
  };
  for (const d of catalog.dishes.values()) add(d.name);
  for (const r of catalog.restaurants.values()) {
    add(r.cuisine);
    add(r.name);
  }
  const vocab = { words: new Set(frequency.keys()), frequency };
  vocabCache.set(catalog, vocab);
  return vocab;
}

/** Optimal string alignment distance (Levenshtein + adjacent transpositions), capped for speed. */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length]![b.length]!;
}

const allowedDistance = (len: number) => (len <= 4 ? 1 : len <= 8 ? 2 : 3);

function closestWord(token: string, vocab: Vocabulary): string | undefined {
  if (token.length < 3) return undefined;
  const max = allowedDistance(token.length);
  let best: { word: string; dist: number; freq: number } | undefined;
  for (const word of vocab.words) {
    const dist = editDistance(token, word, max);
    if (dist > max) continue;
    const freq = vocab.frequency.get(word) ?? 0;
    if (!best || dist < best.dist || (dist === best.dist && freq > best.freq)) best = { word, dist, freq };
  }
  if (best) return best.word;
  if (token.length >= 4) {
    const prefixed = [...vocab.words].filter((w) => w.startsWith(token));
    if (prefixed.length > 0) {
      return prefixed.sort((a, b) => (vocab.frequency.get(b) ?? 0) - (vocab.frequency.get(a) ?? 0))[0];
    }
  }
  return undefined;
}

export function interpretQuery(query: string | undefined, catalog: Catalog): { tokens: string[]; interpretation?: QueryInterpretation } {
  if (!query?.trim()) return { tokens: [] };
  const vocab = vocabulary(catalog);
  const corrections: QueryInterpretation['corrections'] = [];
  const ignored: string[] = [];
  const tokens: string[] = [];

  for (const raw of tokenize(query)) {
    if (raw.length < 2 || /^\d+$/.test(raw)) continue;
    // Filler words are dropped before the vocabulary check. "food" is the one filler that is also a
    // catalogue word (the "Street Food" cuisine), so it counts only next to "street".
    if (DIET_WORDS.has(raw) || (FILLER.has(raw) && !(raw === 'food' && /\bstreet\b/i.test(query)))) {
      ignored.push(raw);
    } else if (vocab.words.has(raw)) {
      tokens.push(raw);
    } else if (Object.hasOwn(SYNONYMS, raw)) {
      tokens.push(SYNONYMS[raw]!);
      corrections.push({ from: raw, to: SYNONYMS[raw]! });
    } else if (FILLER.has(raw)) {
      ignored.push(raw);
    } else {
      const fixed = closestWord(raw, vocab);
      if (fixed) {
        tokens.push(fixed);
        corrections.push({ from: raw, to: fixed });
      } else {
        tokens.push(raw);
      }
    }
  }

  const unique = [...new Set(tokens)];
  return {
    tokens: unique,
    interpretation: { original: query, used: unique.join(' '), corrections, ignored },
  };
}

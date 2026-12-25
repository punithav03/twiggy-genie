import { ALLERGENS, CITIES, type Allergen, type City, type Diet } from './domain';

/**
 * Words people (and AI clients) use for allergens, mapped to dataset values.
 * "nuts" is deliberately broad: it blocks both peanut and tree_nut. A Map, not an object, so
 * words like "constructor" can never match something inherited.
 */
const ALLERGEN_SYNONYMS = new Map<string, readonly Allergen[]>(Object.entries({
  dairy: ['dairy'], milk: ['dairy'], lactose: ['dairy'], cheese: ['dairy'], paneer: ['dairy'],
  butter: ['dairy'], ghee: ['dairy'], cream: ['dairy'], curd: ['dairy'], yogurt: ['dairy'], yoghurt: ['dairy'],
  'milk product': ['dairy'], 'dairy product': ['dairy'], whey: ['dairy'], casein: ['dairy'], khoya: ['dairy'], malai: ['dairy'],
  gluten: ['gluten'], wheat: ['gluten'], maida: ['gluten'], atta: ['gluten'], flour: ['gluten'], barley: ['gluten'],
  rye: ['gluten'], semolina: ['gluten'], rava: ['gluten'], sooji: ['gluten'], suji: ['gluten'],
  soy: ['soy'], soya: ['soy'], soybean: ['soy'], 'soya bean': ['soy'], 'soy bean': ['soy'], tofu: ['soy'],
  'soy sauce': ['soy'], 'soya sauce': ['soy'],
  peanut: ['peanut'], groundnut: ['peanut'], 'ground nut': ['peanut'], moongphali: ['peanut'],
  'tree nut': ['tree_nut'], treenut: ['tree_nut'], almond: ['tree_nut'], cashew: ['tree_nut'], 'cashew nut': ['tree_nut'],
  walnut: ['tree_nut'], pistachio: ['tree_nut'], pista: ['tree_nut'], hazelnut: ['tree_nut'], pecan: ['tree_nut'],
  macadamia: ['tree_nut'], badam: ['tree_nut'], kaju: ['tree_nut'],
  nut: ['peanut', 'tree_nut'],
  egg: ['egg'],
  shellfish: ['shellfish'], 'shell fish': ['shellfish'], prawn: ['shellfish'], shrimp: ['shellfish'], crab: ['shellfish'],
  lobster: ['shellfish'], crustacean: ['shellfish'], seafood: ['shellfish'], 'sea food': ['shellfish'],
} satisfies Record<string, readonly Allergen[]>));

/** "Tree_Nuts", "tree-nuts allergy", "no shell fish": one plain, singular, spaced key. */
function allergenKeys(raw: string): string[] {
  const base = raw
    .toLowerCase()
    .replace(/[_\-\s]+/g, ' ')
    .replace(/[^a-z ]/g, '')
    .replace(/^(?:no|not|without|allergic to|allergy to|avoid)\s+/, '')
    .replace(/\s+(?:allergy|allergies|allergic|intolerance|intolerant|free)$/, '')
    .trim();
  if (!base) return [];
  const singular = base.replace(/(?:ies)$/, 'y').replace(/(?:oes)$/, 'o').replace(/([^s])s$/, '$1');
  return [...new Set([base, singular, base.replace(/ /g, ''), singular.replace(/ /g, '')])];
}

/**
 * Maps free-form allergen words to dataset values. Spelling, case, plurals, underscores and
 * hyphens don't matter ("tree_nuts", "Tree-Nuts", "treenuts" are all tree_nut). Words for
 * allergens the dataset doesn't record (sesame, mustard) can't be checked and are dropped;
 * `unknownAllergenWords` lists them so callers can say so.
 */
export function normalizeAllergens(input: readonly string[]): Allergen[] {
  const out = new Set<Allergen>();
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    for (const key of allergenKeys(raw)) {
      const mapped = ALLERGEN_SYNONYMS.get(key);
      if (mapped) { mapped.forEach((a) => out.add(a)); break; }
    }
  }
  return ALLERGENS.filter((a) => out.has(a));
}

/** The words that could not be matched to any allergen the dataset records. */
export function unknownAllergenWords(input: readonly string[]): string[] {
  return input.filter((raw) => typeof raw === 'string' && raw.trim() !== '' && normalizeAllergens([raw]).length === 0);
}

export function isKnownAllergenWord(word: string): boolean {
  return normalizeAllergens([word]).length > 0;
}

const DIET_SYNONYMS = new Map<string, Diet>(Object.entries({
  veg: 'veg', vegetarian: 'veg', 'pure veg': 'veg', vegan: 'veg',
  eggetarian: 'eggetarian', egg: 'eggetarian', ovo: 'eggetarian', 'ovo vegetarian': 'eggetarian', eggitarian: 'eggetarian',
  jain: 'jain',
  nonveg: 'nonveg', 'non veg': 'nonveg', 'non vegetarian': 'nonveg', nonvegetarian: 'nonveg',
} satisfies Record<string, Diet>));

export function normalizeDiet(input: string): Diet | undefined {
  if (typeof input !== 'string') return undefined;
  const key = input.trim().toLowerCase().replace(/[_\-\s]+/g, ' ');
  return DIET_SYNONYMS.get(key) ?? DIET_SYNONYMS.get(key.replace(/ /g, ''));
}

export function normalizeCity(input: string): City | undefined {
  if (typeof input !== 'string') return undefined;
  const key = input.trim().toLowerCase();
  const aliases = new Map<string, City>([['bangalore', 'Bengaluru'], ['bombay', 'Mumbai'], ['new delhi', 'Delhi'], ['madras', 'Chennai']]);
  return CITIES.find((c) => c.toLowerCase() === key) ?? aliases.get(key);
}

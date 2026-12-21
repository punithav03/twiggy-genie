import { ALLERGENS, CITIES, type Allergen, type City, type Diet } from './domain';

/**
 * Words people (and AI clients) use for allergens, mapped to dataset values.
 * "nuts" is deliberately broad: it blocks both peanut and tree_nut.
 */
const ALLERGEN_SYNONYMS: Record<string, readonly Allergen[]> = {
  dairy: ['dairy'], milk: ['dairy'], lactose: ['dairy'], cheese: ['dairy'], paneer: ['dairy'],
  butter: ['dairy'], ghee: ['dairy'], cream: ['dairy'], curd: ['dairy'], yogurt: ['dairy'], yoghurt: ['dairy'],
  gluten: ['gluten'], wheat: ['gluten'], maida: ['gluten'],
  soy: ['soy'], soya: ['soy'], soybean: ['soy'], soybeans: ['soy'],
  peanut: ['peanut'], peanuts: ['peanut'], groundnut: ['peanut'], groundnuts: ['peanut'],
  tree_nut: ['tree_nut'], treenut: ['tree_nut'], treenuts: ['tree_nut'], 'tree nut': ['tree_nut'],
  'tree nuts': ['tree_nut'], almond: ['tree_nut'], almonds: ['tree_nut'], cashew: ['tree_nut'],
  cashews: ['tree_nut'], walnut: ['tree_nut'], walnuts: ['tree_nut'], pistachio: ['tree_nut'],
  pistachios: ['tree_nut'],
  nut: ['peanut', 'tree_nut'], nuts: ['peanut', 'tree_nut'],
  egg: ['egg'], eggs: ['egg'],
  shellfish: ['shellfish'], prawn: ['shellfish'], prawns: ['shellfish'], shrimp: ['shellfish'],
  shrimps: ['shellfish'], crab: ['shellfish'], crabs: ['shellfish'], lobster: ['shellfish'],
};

/** Maps free-form allergen words to dataset values. Unknown words are dropped. */
export function normalizeAllergens(input: readonly string[]): Allergen[] {
  const out = new Set<Allergen>();
  for (const raw of input) {
    const key = raw.trim().toLowerCase().replace(/[-\s]+/g, ' ');
    const mapped = ALLERGEN_SYNONYMS[key] ?? ALLERGEN_SYNONYMS[key.replace(/ /g, '_')];
    mapped?.forEach((a) => out.add(a));
  }
  return ALLERGENS.filter((a) => out.has(a));
}

export function isKnownAllergenWord(word: string): boolean {
  return normalizeAllergens([word]).length > 0;
}

const DIET_SYNONYMS: Record<string, Diet> = {
  veg: 'veg', vegetarian: 'veg', 'pure veg': 'veg',
  eggetarian: 'eggetarian', egg: 'eggetarian', ovo: 'eggetarian', 'ovo vegetarian': 'eggetarian',
  jain: 'jain',
  nonveg: 'nonveg', 'non veg': 'nonveg', non_veg: 'nonveg', 'non vegetarian': 'nonveg', 'non-veg': 'nonveg',
};

export function normalizeDiet(input: string): Diet | undefined {
  const key = input.trim().toLowerCase().replace(/-/g, ' ').replace(/\s+/g, ' ');
  return DIET_SYNONYMS[key] ?? DIET_SYNONYMS[key.replace(/ /g, '')];
}

export function normalizeCity(input: string): City | undefined {
  const key = input.trim().toLowerCase();
  const aliases: Record<string, City> = { bangalore: 'Bengaluru', bombay: 'Mumbai', 'new delhi': 'Delhi', madras: 'Chennai' };
  return CITIES.find((c) => c.toLowerCase() === key) ?? aliases[key];
}

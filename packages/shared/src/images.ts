/**
 * Dish photos: one photo per base dish ("Kadai Paneer (Regular)" -> kadai-paneer),
 * served by the web app from /dishes/<slug>.webp. Credits: apps/web/public/dishes/CREDITS.md.
 */
const VARIANT = /\s*\((?:regular|special|large|combo|small|mini|half|full|coastal)\)\s*$/i;

export function dishBaseName(name: string): string {
  let base = name.trim();
  // Names can carry more than one suffix: "Veg Thali (Coastal) (Regular)".
  while (VARIANT.test(base)) base = base.replace(VARIANT, '').trim();
  return base;
}

export function dishImageSlug(name: string): string {
  return dishBaseName(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function dishImagePath(name: string): string {
  return `/dishes/${dishImageSlug(name)}.webp`;
}

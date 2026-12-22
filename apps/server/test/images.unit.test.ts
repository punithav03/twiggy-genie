import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { dishBaseName, dishImagePath, dishImageSlug } from '@twiggy/shared';
import { data } from './helpers';

const PUBLIC = path.resolve(__dirname, '../../web/public');

describe('dish photos', () => {
  it('maps size/variant names to one photo per dish', () => {
    expect(dishBaseName('Kadai Paneer (Regular)')).toBe('Kadai Paneer');
    expect(dishImageSlug('Veg Thali (Coastal)')).toBe('veg-thali');
    expect(dishImageSlug('Veg Thali (Coastal) (Regular)')).toBe('veg-thali');
    expect(dishImagePath('Hyderabadi Chicken Biryani (Large)')).toBe('/dishes/hyderabadi-chicken-biryani.webp');
  });

  it('has a photo for every dish in the dataset', () => {
    const missing = [...new Set(data.dishes.map((d) => dishImagePath(d.name)))].filter((p) => !fs.existsSync(path.join(PUBLIC, p)));
    expect(missing).toEqual([]);
  });

  it('credits every photo it ships', () => {
    const credits = fs.readFileSync(path.join(PUBLIC, 'dishes/CREDITS.md'), 'utf8');
    for (const f of fs.readdirSync(path.join(PUBLIC, 'dishes')).filter((x) => x.endsWith('.webp'))) {
      expect(credits.toLowerCase(), f).toContain(`| ${data.dishes.map((d) => dishBaseName(d.name)).find((n) => dishImageSlug(n) === f.slice(0, -5))?.toLowerCase() ?? f}`.replace(' (coastal)', ''));
    }
  });
});

import { ALLERGEN_LABELS, DIET_LABELS, type Allergen, type Diet, type VegType } from '@twiggy/shared';
import type { ErrorCode } from '../lib/errors';

/**
 * The safety rules for a single dish. Every path that can put food in a cart
 * (REST API, MCP tools, Genie, group orders) goes through these functions.
 */

export interface SafetyProfile {
  diet: Diet;
  /** Profile allergens plus any the user mentioned in the current conversation. */
  allergens: readonly string[];
}

export interface DishFacts {
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: readonly string[];
}

/** Diet rule (PRD 6.1). */
export function dietAllows(diet: Diet, dish: Pick<DishFacts, 'vegType' | 'jainFriendly'>): boolean {
  switch (diet) {
    case 'veg':
      return dish.vegType === 'veg';
    case 'eggetarian':
      return dish.vegType === 'veg' || dish.vegType === 'egg';
    case 'jain':
      return dish.jainFriendly && dish.vegType === 'veg';
    case 'nonveg':
      return true;
  }
}

/** Allergens in the dish that the user avoids (PRD 6.2). Empty means safe. */
export function allergenConflicts(dishAllergens: readonly string[], avoid: readonly string[]): string[] {
  if (avoid.length === 0) return [];
  const avoidSet = new Set(avoid);
  return dishAllergens.filter((a) => avoidSet.has(a));
}

export type SafetyVerdict =
  | { ok: true }
  | { ok: false; code: Extract<ErrorCode, 'DIET_CONFLICT' | 'ALLERGEN_CONFLICT'>; reason: string; allergens?: string[] };

const VEG_TYPE_WORDS: Record<VegType, string> = { veg: 'vegetarian', egg: 'contains egg', nonveg: 'non-vegetarian' };

export function checkDishSafety(profile: SafetyProfile, dish: DishFacts): SafetyVerdict {
  if (!dietAllows(profile.diet, dish)) {
    const what = profile.diet === 'jain' && dish.vegType === 'veg' ? 'not Jain-friendly' : VEG_TYPE_WORDS[dish.vegType];
    return {
      ok: false,
      code: 'DIET_CONFLICT',
      reason: `${dish.name} is ${what}; the profile diet is ${DIET_LABELS[profile.diet].toLowerCase()}.`,
    };
  }
  const conflicts = allergenConflicts(dish.allergens, profile.allergens);
  if (conflicts.length > 0) {
    const names = conflicts.map((a) => ALLERGEN_LABELS[a as Allergen]?.toLowerCase() ?? a).join(', ');
    return {
      ok: false,
      code: 'ALLERGEN_CONFLICT',
      reason: `${dish.name} contains ${names}, which the user avoids.`,
      allergens: conflicts,
    };
  }
  return { ok: true };
}

export function isDishSafe(profile: SafetyProfile, dish: DishFacts): boolean {
  return checkDishSafety(profile, dish).ok;
}

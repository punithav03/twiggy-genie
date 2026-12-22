import { normalizeAllergens, type City, type Diet } from '@twiggy/shared';
import type { User } from '../db/schema';
import type { SafetyProfile } from '../guardrails/rules';

/** Who is shopping, and any limits they stated in the current conversation. */
export interface Shopper {
  userId: string;
  name: string;
  city: City;
  area: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: readonly string[];
  budget: number;
}

/**
 * Limits the user said in a conversation ("no peanuts", "under ₹300").
 * They tighten the profile for that conversation and are enforced in code.
 */
export interface SessionLimits {
  extraAllergens?: readonly string[];
  maxTotal?: number;
}

export function shopperFromUser(user: User): Shopper {
  return {
    userId: user.id,
    name: user.name,
    city: user.city as City,
    area: user.area,
    address: user.address,
    lat: user.lat,
    lng: user.lng,
    diet: user.diet,
    allergens: user.allergens,
    budget: user.budget,
  };
}

export function safetyProfile(shopper: Shopper, limits: SessionLimits = {}): SafetyProfile {
  const extra = normalizeAllergens(limits.extraAllergens ?? []);
  return { diet: shopper.diet, allergens: [...new Set([...shopper.allergens, ...extra])] };
}

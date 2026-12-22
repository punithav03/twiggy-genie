import { normalizeAllergens } from '@twiggy/shared';

/**
 * Limits a user states in conversation ("under ₹300", "no peanuts", "300 ke andar").
 * Parsed by code and forced into every cart and preview call (PRD 6.2, 6.7), so
 * the model can never drop them.
 */
export interface StatedLimits {
  maxTotal?: number;
  allergens: string[];
  vegOnly: boolean;
}

const NUM = String.raw`(?:rs\.?|inr|₹)?\s*(\d{2,5})(?:\s*(?:rs|rupees|bucks|₹))?`;
const BUDGET_PATTERNS: RegExp[] = [
  new RegExp(String.raw`\b(?:under|below|less than|within|max(?:imum)?|up ?to|no more than|not more than|budget(?: of| is)?)\s*${NUM}`, 'i'),
  new RegExp(String.raw`${NUM}\s*(?:ke andar|ke andhar|ke neeche|se kam|tak|or less|max|budget)\b`, 'i'),
  new RegExp(String.raw`[<≤]\s*${NUM}`, 'i'),
];

/** Words that name allergens after "no", "without", "allergic to"…, or before "-free". */
const ALLERGEN_PHRASE = /\b(?:no|without|allergic to|allergy to|avoid(?:ing)?|skip|hold the|minus|bina|nahi)\s+((?:[a-z_-]+(?:\s*(?:,|and|or|&)\s*|\s+)?){1,4})/gi;
const FREE_SUFFIX = /\b([a-z_ ]{3,20}?)[\s-]free\b/gi;

export function parseLimits(message: string): Partial<StatedLimits> {
  const text = message.toLowerCase();
  const out: Partial<StatedLimits> = {};

  for (const re of BUDGET_PATTERNS) {
    const m = re.exec(text);
    if (m?.[1]) {
      const n = Number(m[1]);
      if (n >= 50 && n <= 100000) { out.maxTotal = n; break; }
    }
  }

  const words: string[] = [];
  for (const m of text.matchAll(ALLERGEN_PHRASE)) words.push(...(m[1] ?? '').split(/[\s,&]+|and|or/));
  for (const m of text.matchAll(FREE_SUFFIX)) words.push(...(m[1] ?? '').trim().split(/\s+/).slice(-2), (m[1] ?? '').trim());
  const allergens = normalizeAllergens(words.filter(Boolean));
  if (allergens.length) out.allergens = allergens;

  if (/\b(?:i am|i'm|im|i’m)\s+(?:a\s+)?(?:pure\s+)?(?:vegetarian|veg|vegan)\b/.test(text) || /\bveg only\b|\bonly veg\b/.test(text)) out.vegOnly = true;
  return out;
}

/** Merges new limits into the conversation's: a new budget replaces the old one; allergens only accumulate. */
export function mergeLimits(current: StatedLimits, next: Partial<StatedLimits>): StatedLimits {
  return {
    maxTotal: next.maxTotal ?? current.maxTotal,
    allergens: [...new Set([...current.allergens, ...(next.allergens ?? [])])],
    vegOnly: current.vegOnly || Boolean(next.vegOnly),
  };
}

const YES = /^(?:yes|yeah|yea|yep|yup|ya|yess+|sure|ok|okay|okk*|k|confirm(?:ed)?|go ahead|go for it|do it|order it|book it|place (?:it|the order|my order|that)|please do|haan|haa|han|ha|ji|haan ji|ji haan|theek hai|thik hai|chalo|kar do|karo|done|perfect|sounds good|that'?s fine)\b/;
const NEGATION = /\b(?:no|not|don'?t|do not|wait|hold on|cancel|change|instead|nahi|nahin|mat|ruko|but)\b/;

/** True only for a clear, unconditional yes ("yes", "ok place it", "haan"). */
export function isAffirmative(message: string): boolean {
  const t = message.trim().toLowerCase().replace(/[!.,]+$/g, '').replace(/\s+/g, ' ');
  if (!t || t.length > 80) return false;
  return YES.test(t) && !NEGATION.test(t);
}

const CART_VERBS = /\b(?:add|order|buy|book|get (?:me|us)|bring|place|put|send (?:me|us)|deliver|give me|i'?ll (?:take|have|go with|get)|i'?d like (?:the|a|an|to order)|i (?:want|need) (?:the|that|this|it|one|two|three|\d)|let'?s (?:get|go with|order)|make it|change|swap|replace|remove|instead|one more|another|increase|reduce|double|cart|checkout|my usual|the usual|same again|repeat)\b/;
const PICKS = /\b(?:(?:first|second|third|last|1st|2nd|3rd) one|that one|this one|both of them|both)\b/;
const HINDI = /\b(?:mangwa\w*|mangao|daal do|dal do|add kar\w*|order kar\w*|le lo|de do|bhej do)\b/;
const QUANTITY_FIRST = /^(?:\d{1,2}|one|two|three|four|five|ek|do|teen|char)\s+[a-z]/;

/**
 * True when the user's own words ask to put something in (or change) the cart:
 * "add a masala dosa", "order butter chicken", "the first one", "2 vada pav", "dal do".
 * "I need spicy food" or "show me options" is not: then Genie suggests and the user taps Add.
 */
export function wantsCartChange(message: string): boolean {
  const t = message.trim().toLowerCase();
  return CART_VERBS.test(t) || PICKS.test(t) || HINDI.test(t) || QUANTITY_FIRST.test(t);
}

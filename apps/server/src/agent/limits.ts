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

/** Hinglish words that rarely appear in English sentences: used to answer in the user's language. */
const HINGLISH = /\b(?:haan|haa|nahi|nahin|kar|karo|kardo|dijiye|chahiye|kuch|kya|hai|hain|mujhe|aur|bhi|wala|wali|daal|bas|itna|theek|thik|jaldi|andar|tak|accha|acha|chalega|bhai|yaar)\b/;
export function isHinglish(message: string): boolean {
  const hits = message.toLowerCase().match(new RegExp(HINGLISH.source, 'g'))?.length ?? 0;
  return hits >= 2 || (hits === 1 && message.trim().split(/\s+/).length <= 4);
}

/** True only for a clear, unconditional yes ("yes", "ok place it", "haan"). */
/** "That's all" lead-ins that may come before the yes: "bas itna hi, order kar do", "that's it, place it". */
const LEAD_IN = /^(?:(?:bas|bas itna(?: hi)?|itna hi|that'?s (?:all|it)|thats (?:all|it)|nothing else|all good|great|cool|nice|thanks|thank you|ok|okay|perfect|haan|ji)[\s,;.!-]*)+/;
/** Hinglish ways to say "place the order". */
const ORDER_IT = /^(?:order|place|confirm|book)(?: (?:it|this|order))? (?:kar|kr)(?: do| dijiye| dena| de)\b|^(?:order|place) (?:kar|kr)o\b/;

export function isAffirmative(message: string): boolean {
  const t = message.trim().toLowerCase().replace(/[!.,]+$/g, '').replace(/\s+/g, ' ');
  if (!t || t.length > 80 || NEGATION.test(t)) return false;
  const rest = t.replace(LEAD_IN, '').trim();
  return YES.test(t) || YES.test(rest) || ORDER_IT.test(rest);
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

/** The allergens Twiggy's menus record. Anything else can't be checked. */
export const CHECKED_ALLERGENS_TEXT = 'dairy, gluten, soy, peanut, tree nuts, egg and shellfish';

const ALLERGY_PHRASES: RegExp[] = [
  /\ballerg(?:ic|y|ies)\s+(?:to|from|of)\s+([^.!?;]+)/gi,
  /\bintoleran(?:t|ce)\s+(?:to\s+)?([^.!?;]+)/gi,
  /\b(?:can'?t|cannot|can not)\s+(?:eat|have)\s+([^.!?;]+)/gi,
  /\b([a-z]+(?:\s+[a-z]+)?)\s+(?:allergy|allergies|intolerance)\b/gi,
];
const NOT_A_FOOD = new Set(['i', 'a', 'an', 'the', 'have', 'has', 'had', 'am', 'my', 'me', 'some', 'any', 'very', 'severe', 'mild', 'bad', 'food', 'foods', 'so', 'also', 'too', 'and', 'or', 'please', 'but', 'it', 'that', 'this', 'with', 'of', 'no', 'serious', 'little', 'bit', 'anything', 'things', 'stuff', 'spicy', 'something', 'sweet', 'light', 'healthy', 'nice', 'good', 'want', 'need', 'like', 'would', 'could', 'order', 'under', 'show', 'find', 'get', 'lunch', 'dinner', 'breakfast', 'snack', 'meal', 'dish', 'dishes']);
const STOP_AT = /\b(?:so|but|please|and then|show|find|get|order|give|any|in|for|with|today)\b.*$/i;

/**
 * Allergies the user names that Twiggy's data can't check ("allergic to sesame", "mustard allergy"),
 * so Genie can warn plainly instead of silently ignoring them.
 */
export function uncheckedAllergies(message: string): string[] {
  const text = message.toLowerCase();
  const found = new Set<string>();
  for (const re of ALLERGY_PHRASES) {
    for (const m of text.matchAll(re)) {
      const segment = (m[1] ?? '').replace(STOP_AT, '');
      for (const part of segment.split(/,|\/|&|\band\b|\bor\b/)) {
        const words = part.trim().split(/\s+/).filter((w) => w && !NOT_A_FOOD.has(w)).slice(0, 2);
        if (!words.length) continue;
        const phrase = words.join(' ').replace(/[^a-z ]/g, '').trim();
        if (phrase.length < 3) continue;
        if (normalizeAllergens([phrase]).length || words.some((w) => normalizeAllergens([w]).length)) continue;
        found.add(phrase);
      }
    }
  }
  return [...found];
}

export function uncheckedAllergyWarning(names: string[]): string {
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `Please note: I can't check for ${list}. Twiggy's menus only record ${CHECKED_ALLERGENS_TEXT}, so please confirm with the restaurant before you order.\n\n`;
}

// ---------------------------------------------------------------- instant replies (no model)

export type SmallTalk = 'greet' | 'thanks' | 'help' | 'bye';
const GREET = /^(?:hi+|hello+|hey+|hiya|yo|namaste|namaskar|hola|good (?:morning|afternoon|evening)|gm|hey there|hi there|hello there|hi genie|hello genie|hey genie)(?: genie)?$/;
const THANKS = /^(?:(?:ok(?:ay)?|great|cool|nice|awesome|perfect)\s*)?(?:thanks?(?: a lot| so much| you(?: so much)?)?|thank you(?: so much)?|thx|ty|shukriya|dhanyavad|dhanyawad)(?: genie)?$/;
const HELP = /^(?:help|what can you do|who are you|what do you do|how does this work|how do i order|what is this)$/;
const BYE = /^(?:bye+|goodbye|see you|see ya|good night|gn|tata|alvida)$/;

/** A pure greeting, thanks, help or goodbye: answered instantly in code, no model call. */
export function smallTalk(message: string): SmallTalk | null {
  const t = message.trim().toLowerCase().replace(/[!.?,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 40) return null;
  if (GREET.test(t)) return 'greet';
  if (THANKS.test(t)) return 'thanks';
  if (HELP.test(t)) return 'help';
  if (BYE.test(t)) return 'bye';
  return null;
}

const ORDINALS: Array<[RegExp, number | 'last']> = [
  [/\b(?:first|1st|pehla|pehli|pehle|pahla|pahli)\b/, 0],
  [/\b(?:second|2nd|dusra|dusri|doosra|doosri|dusre)\b/, 1],
  [/\b(?:third|3rd|teesra|teesri|tisra|tisri)\b/, 2],
  [/\b(?:fourth|4th|chautha|chauthi|chotha)\b/, 3],
  [/\b(?:last|aakhri|akhri)\b/, 'last'],
];
const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
/** Anything that changes the request: these go to the model instead of the instant path. */
const NOT_SIMPLE = /\b(?:no|not|don'?t|instead|but|without|less|more spicy|extra|change|remove|cancel|nahi|mat|bina|why|what|which|how|is it|are they|show|other|another|different|cheaper|else)\b|\?/;

/**
 * "the first one", "pehla wala daal do", "add 2 of the second", "1": the user picking one of the
 * dish cards on screen. Returns the card index and quantity, or null when it's anything more.
 */
export function pickFromShown(message: string, cardCount: number): { index: number; quantity: number; explicit: boolean } | null {
  const t = message.trim().toLowerCase().replace(/[!.,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || cardCount === 0 || t.split(' ').length > 9 || NOT_SIMPLE.test(t)) return null;
  let index: number | undefined;
  if (/^\d$/.test(t)) index = Number(t) - 1; // just "2"
  else {
    for (const [re, i] of ORDINALS) if (re.test(t)) { index = i === 'last' ? cardCount - 1 : i; break; }
    if (index === undefined) {
      const n = /^(?:(?:option|number|no)\s*)?#?(\d)(?:\s+(?:one|please|pls|wala|wali))*$/.exec(t);
      if (n) index = Number(n[1]) - 1;
    }
  }
  if (index === undefined || index < 0 || index >= cardCount) return null;
  const q = /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:x\b|×|of\b|plates?\b|portions?\b|orders?\b)/.exec(t);
  const quantity = q ? (NUM_WORDS[q[1]!] ?? Number(q[1])) : 1;
  return quantity >= 1 && quantity <= 20 ? { index, quantity, explicit: Boolean(q) } : null;
}

const QTY_WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20 };
/**
 * How many the user asked for, when they said a number before the dish: "order 10 paneer biryanis",
 * "get me two dosas". Not prices, times or people ("under 300", "in 30 minutes", "for 4 people").
 */
export function requestedQuantity(message: string): number | undefined {
  const t = message.toLowerCase();
  const m = /(?<![₹\d.])(?<!(?:under|below|within|in|upto|up to|max|budget|rs|for|than)\s)\b(\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)\s+(?!rupees?\b|rs\b|mins?\b|minutes?\b|hours?\b|people\b|persons?\b|of us\b|km\b|pm\b|am\b)[a-z]/.exec(t);
  if (!m) return undefined;
  const n = QTY_WORDS[m[1]!] ?? Number(m[1]);
  return n >= 2 && n <= 20 ? n : undefined;
}

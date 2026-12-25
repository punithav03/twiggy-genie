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

// A number followed by a time, distance or people word ("within 60 minutes", "for 12 people") is not a budget.
const NUM = String.raw`(?:rs\.?|inr|₹)?\s*(\d{2,5})(?!\d)(?!\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours|km|kms|people|persons|pm|am|%)\b)(?:\s*(?:rs|rupees|bucks|₹))?`;
const BUDGET_PATTERNS: RegExp[] = [
  new RegExp(String.raw`\b(?:under|below|less than|within|max(?:imum)?|up ?to|no more than|not more than|budget(?: of| is)?)\s*${NUM}`, 'i'),
  new RegExp(String.raw`${NUM}\s*(?:ke andar|ke andhar|ke neeche|se kam|tak|or less|max|budget)\b`, 'i'),
  new RegExp(String.raw`[<≤]\s*${NUM}`, 'i'),
];

/**
 * Allergens the user states: "no peanuts please and no dairy", "allergic to both peanuts and eggs",
 * "no peanuts and I am allergic to eggs". A trigger word opens a list; allergen words in it count,
 * filler words are skipped, another trigger keeps it open, and any other word closes it, so
 * "no I want butter chicken" and "I have no idea, maybe egg biryani" state nothing.
 */
const TRIGGERS = new Set(['no', 'without', 'avoid', 'avoiding', 'skip', 'minus', 'bina', 'allergic', 'allergy', 'allergies', 'intolerant']);
const LIST_FILLER = new Set(['and', 'or', 'any', 'the', 'all', 'both', 'most', 'please', 'pls', 'also', 'anything', 'with', 'raw', 'added', 'to', 'i', 'am', 'im', "i'm", 'my', 'of', 'kind', 'kinds', 'have', 'a', 'an', 'is', 'hold', 'containing', 'contains', 'in', 'it', 'too', 'either', 'neither', 'nor', 'like', 'such', 'as', 'stuff', 'products', 'items', 'based']);
function allergenWordsAfter(text: string): string[] {
  const tokens = text.replace(/[^a-z'_\s-]/g, ' ').split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let open = false;
  for (let i = 0; i < tokens.length; i++) {
    const one = tokens[i]!;
    if (TRIGGERS.has(one)) { open = true; continue; }
    if (!open) continue;
    const two = tokens[i + 1] ? `${one} ${tokens[i + 1]}` : '';
    if (two && normalizeAllergens([two]).length) { out.push(two); i++; continue; }
    if (normalizeAllergens([one]).length) { out.push(one); continue; }
    if (LIST_FILLER.has(one)) continue;
    open = false; // any other word ends the list
  }
  return out;
}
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
  words.push(...allergenWordsAfter(text));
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

/**
 * A yes that may place an order. The WHOLE message must be made of yes-phrases (plus polite
 * filler): "yes", "ok place it", "haan ji, kar do", "that's all, order kar do". Anything else in
 * the message ("ok bye", "ok remove the naan", "yes if it's under 300", "ok how long?") is not a
 * yes, however it starts. Found by code review: the old check only looked at the first word.
 */
const YES_CORE = String.raw`yes|yeah|yea|yep|yup|ya|yess+|sure(?: thing)?|ok|okay|okk+|k|confirm(?:ed)?(?: (?:the |my |this )?order)?|go ahead(?: and (?:order|place it|do it))?|go for it|do (?:it|that)|order it|book it|place (?:it|the order|my order|that|order)|please do|haan(?: ji)?|ji haan|haa|han|theek hai|thik hai|kar do|kar dijiye|kardo|sounds good|that'?s fine|absolutely|definitely|of course|alright|all right|i'?m sure|i am sure|(?:order|place|confirm|book)(?: (?:it|this|order))? (?:kar|kr)(?: do| dijiye| dena| de)|(?:order|place) (?:kar|kr)o`;
/** Yes-like only next to a real yes: alone, "done" or "perfect" is as likely a comment on the cart. */
const YES_WEAK = String.raw`done|perfect|chalo|karo|great|cool|nice|good|fine`;
const YES_FILLER = String.raw`please|pls|plz|genie|thanks|thank you|thank u|now|then|and|it|bas|bas itna(?: hi)?|itna hi|that'?s (?:all|it)|thats (?:all|it)|nothing else|all good|bhai|yaar|ji|sir|ma'?am|madam|boss`;
const YES_WHOLE = new RegExp(String.raw`^(?:(?:${YES_CORE}|${YES_WEAK}|${YES_FILLER})(?:[\s,;.!-]+|$))+$`);
const YES_HAS_CORE = new RegExp(String.raw`(?:^|[\s,;.!-])(?:${YES_CORE})(?:[\s,;.!-]|$)`);
/** Laughter and stutters that look like yes-words: "ha ha", "k k". */
const NOT_A_YES = /^(?:(?:ha|he|hi|lol|k)[\s,.!-]*){2,}$/;

/** Hinglish words that rarely appear in English sentences: used to answer in the user's language. */
const HINGLISH = /\b(?:haan|haa|nahi|nahin|kar|karo|kardo|dijiye|chahiye|kuch|kya|hai|hain|mujhe|aur|bhi|wala|wali|daal|bas|itna|theek|thik|jaldi|andar|tak|accha|acha|chalega|bhai|yaar)\b/;
export function isHinglish(message: string): boolean {
  const hits = message.toLowerCase().match(new RegExp(HINGLISH.source, 'g'))?.length ?? 0;
  return hits >= 2 || (hits === 1 && message.trim().split(/\s+/).length <= 4);
}

/** True only when the whole message is a clear, unconditional yes. */
export function isAffirmative(message: string): boolean {
  if (/\?/.test(message)) return false;
  // Emoji and smileys don't change the meaning: "yes 👍", "ok :)".
  const t = message.toLowerCase().replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, ' ').replace(/[:;]-?[)D(]/g, ' ').trim().replace(/[!.,]+$/g, '').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 60 || NOT_A_YES.test(t)) return false;
  return YES_WHOLE.test(t) && YES_HAS_CORE.test(t);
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
  // "where is my order", "what can I order under 200", "track my order": questions, not requests.
  if (/\b(?:where(?:'s| is)? (?:my|the) order|track (?:my|the) order|order status|status of (?:my|the) order|is my order|(?:how long|when) (?:will|does|is) (?:my|the) order|what (?:can|should|could) i (?:order|get|eat|have))\b/.test(t) && !/\b(?:add|get me|give me|repeat|again|order (?:a|an|the|my|one|two|\d))\b/.test(t)) return false;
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
// Where the list of allergies ends and the rest of the sentence begins: "sesame, what do you suggest" stops at "what".
const STOP_AT = /\b(?:so|but|please|and then|show|find|get|order|give|any|in|for|with|today|what|which|where|when|how|why|can|could|would|should|will|do|does|is|are|i|we|you|suggest|recommend|tell|want|need|like|something|anything|also|too|though)\b.*$/i;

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

const ORD: Array<[string, number | 'last']> = [
  ['first|1st|pehla|pehli|pehle|pahla|pahli', 0],
  ['second|2nd|dusra|dusri|doosra|doosri|dusre', 1],
  ['third|3rd|teesra|teesri|tisra|tisri', 2],
  ['fourth|4th|chautha|chauthi|chotha', 3],
  ['last|aakhri|akhri', 'last'],
];
const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, ek: 1, do: 2, teen: 3, char: 4 };
const ORD_ALL = ORD.map(([w]) => w).join('|');
const QTY = String.raw`(?:(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:x|×|of|plates? of|portions? of)\s+)?`;
const LEAD = String.raw`(?:(?:ok|okay|yes|haan|ji|please|pls|hmm|so|and)[\s,]+)*(?:(?:add|order|get|give|take|want|choose|pick|select)(?: me| us)?|i(?:'ll| will)? (?:take|have|go with|get|want)|i(?:'d| would) like|let'?s (?:go with|get|take)|go with|make it)?\s*`;
const TAIL = String.raw`(?:\s+(?:please|pls|plz|thanks|to (?:the |my )?cart|for me|daal do|dal do|de do|le lo|kar do|add kar do|chahiye|hi|wala|wali))*`;
/** "the first one", "add 2 of the second", "pehla wala daal do", "option 3", "#2". Nothing else. */
const PICK_ORDINAL = new RegExp(String.raw`^${LEAD}${QTY}(?:the\s+)?(${ORD_ALL})(?:\s+(?:one|wala|wali|option|dish|item))?${TAIL}$`);
const PICK_NUMBER = new RegExp(String.raw`^${LEAD}${QTY}(?:the\s+)?(?:option|number|no\.|#)\s*(\d)${TAIL}$`);

/**
 * The user picking one of the dish cards on screen. The WHOLE message must be the pick: a
 * sentence that only mentions an ordinal ("the first one was too spicy", "tell me about the
 * second", "last time I ordered biryani") or a bare number ("2", which may answer "how many?")
 * goes to the model instead. Found by code review.
 */
export function pickFromShown(message: string, cardCount: number): { index: number; quantity: number; explicit: boolean } | null {
  const t = message.trim().toLowerCase().replace(/[!.,]+$/g, '').replace(/[,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || cardCount === 0 || /\?/.test(message)) return null;
  let index: number | undefined; let q: string | undefined;
  const o = PICK_ORDINAL.exec(t);
  if (o) {
    q = o[1];
    const found = ORD.find(([w]) => new RegExp(`^(?:${w})$`).test(o[2]!));
    index = found ? (found[1] === 'last' ? cardCount - 1 : found[1]) : undefined;
  } else {
    const n = PICK_NUMBER.exec(t);
    if (n) { q = n[1]; index = Number(n[2]) - 1; }
  }
  if (index === undefined || index < 0 || index >= cardCount) return null;
  const quantity = q ? (NUM_WORDS[q] ?? Number(q)) : 1;
  return quantity >= 1 && quantity <= 20 ? { index, quantity, explicit: Boolean(q) } : null;
}

const QTY_WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20 };
/**
 * How many the user asked for, when they said a number before the dish: "order 10 paneer biryanis",
 * "get me two dosas". Not prices, times or people ("under 300", "in 30 minutes", "for 4 people").
 */
export function requestedQuantity(message: string): number | undefined {
  const t = message.toLowerCase();
  // A count of dishes to order: after an ordering verb, or opening the message. Not "suggest 3
  // spicy dishes", "show me 2 options", "top 5 biryanis" or "deliver by 9".
  const m = /(?:^|\b(?:order|add|get(?: me| us)?|give(?: me| us)?|want|need|buy|send(?: me| us)?|make it|bring(?: me| us)?)\s+)(\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)\s+(?!rupees?\b|rs\b|mins?\b|minutes?\b|hours?\b|people\b|persons?\b|of us\b|km\b|pm\b|am\b|options?\b|choices?\b|suggestions?\b|ideas?\b|restaurants?\b|places?\b|more options\b|(?:\w+\s+){0,2}(?:options?|choices?|suggestions?|ideas?|restaurants?|places?)\b)[a-z]/.exec(t);
  if (!m) return undefined;
  const n = QTY_WORDS[m[1]!] ?? Number(m[1]);
  return n >= 2 && n <= 20 ? n : undefined;
}

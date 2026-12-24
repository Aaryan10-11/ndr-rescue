/**
 * Word lists for English, Hinglish, Hindi and Tamil.
 * `whole` words must stand alone. `stems` may appear inside a longer word, which
 * Tamil needs because it adds endings to words.
 */
export function matcher(whole: string, stems = ''): RegExp {
  const alone = `(?<![\\p{L}\\p{M}\\p{N}])(?:${whole})(?![\\p{L}\\p{M}\\p{N}])`;
  return new RegExp(stems ? `${alone}|${stems}` : alone, 'iu');
}

/** Same characters for the same text: ASCII digits, plain quotes, single spaces. */
export function normalise(text: string): string {
  return text.normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/[௦-௯]/g, (d) => String(d.charCodeAt(0) - 0x0be6))
    .replace(/[’‘]/g, "'").replace(/[^\S\n]+/g, ' ').trim();
}

export type Language = 'en' | 'hinglish' | 'hi' | 'ta';

const HINGLISH = /(?<![a-z])(hai|hain|nahi|nahin|nhi|mera|meri|mujhe|main|mein|kal|parso|parson|subah|shaam|dopahar|bhej|bhejo|bhejna|karo|kardo|karna|kar|haan|han|haa|ji|theek|thik|sahi|galat|ghar|chahiye|kya|kyun|aur|lekin|abhi|baad|baje|aao|aana|aaj|paas|wapas|paisa|paise|kaun|kab|bhai|bhaiya|tum|aap|ko|se|pe|tha|thi|raha|rahi|lunga|lungi|dunga|mat|band|hoon|hun|hu|wala|liye|toh|bhi|achha|accha|ek|jao|kiya|mangwaya|order nahi)(?![a-z])/gi;
const TANGLISH = /(?<![a-z])(venum|vendam|venam|naalai|naalaikku|nalaikku|nalaiku|seri|aama|aamaa|illai|illa|pannunga|panna|kaalai|maalai|madhiyam|anuppunga|varunga|vaanga|enakku|nandri|innaiku|innaikku|panam|enna|epdi)(?![a-z])/gi;
const ENGLISH = /(?<![a-z])(the|is|are|was|were|it|this|that|please|want|deliver|delivery|tomorrow|today|yes|correct|not|don't|i|my|you|can|will|would|come|send|morning|afternoon|evening|after|what|when|why|how|never|wrong|address|pay|cancel|return|thanks|thank|and|to|for|me|have|am)(?![a-z])/gi;

/** The language of this message, or the current one when there is too little to tell. */
export function detectLanguage(text: string, current: Language): Language {
  if (/\p{Script=Tamil}/u.test(text)) return 'ta';
  if (/\p{Script=Devanagari}/u.test(text)) return 'hi';
  const count = (re: RegExp) => new Set((text.match(re) ?? []).map((w) => w.toLowerCase())).size;
  const tamil = count(TANGLISH), hindi = count(HINGLISH), english = count(ENGLISH);
  if (tamil > 0 && tamil >= hindi) return 'ta';
  if (hindi > 0 && hindi * 2 >= english) return 'hinglish';
  // One English word ("ok", "yes") does not mean the customer changed language.
  if (english > 0 && (current === 'en' || text.split(' ').length > 2)) return 'en';
  return current;
}

const NORTH = new Set(['delhi', 'lucknow', 'patna', 'jaipur', 'mumbai']);
const TAMIL_NADU = new Set(['chennai', 'coimbatore']);

/** First message only: the TMS language if there is one, otherwise a guess from the city. */
export function startingLanguage(preferred: string | null, city: string): Language {
  if (preferred === 'hi' || preferred === 'ta' || preferred === 'en' || preferred === 'hinglish') return preferred;
  const place = city.toLowerCase();
  return TAMIL_NADU.has(place) ? 'ta' : NORTH.has(place) ? 'hinglish' : 'en';
}

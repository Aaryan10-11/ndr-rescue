import { parseSchedule } from './schedule.ts';
import { matcher } from './words.ts';

export interface AddressParts { line1?: string; landmark?: string; pincode?: string; city?: string }
export interface AddressResult extends AddressParts {
  /** The message without the address, so "Flat 5" is never read as 5 o'clock. */
  rest: string;
  /** The exact pieces of text to hide from the AI provider. */
  spans: string[];
}
export type AddressField = 'line1' | 'landmark' | 'pincode';
/** `collecting`: we have asked for an address, so unlabelled text is probably part of one. */
export interface AddressContext { collecting: boolean; expect?: AddressField }

export const NO_LANDMARK = 'Not provided';
export const PHONE = /(?<!\d)(?:\+?91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}(?!\d)/g;

const MARKER = matcher("flat|house|h ?no|plot|door|d ?no|block|tower|wing|villa|apartments?|apts?|society|sector|street|road|rd|lane|gali|galli|nagar|colony|cross|phase|layout|enclave|vihar|extension|extn|chowk|marg|mohalla|residency|heights|building|bldg|makaan|makan|quarters?|salai|theru",
  'मकान|फ्लैट|फ़्लैट|गली|सेक्टर|रोड|नगर|कॉलोनी|प्लॉट|मंज़िल|தெரு|நகர்|வீடு|வீட்டு எண்|பிளாட்|சாலை|குறுக்கு');
const LEAD_IN = /^(?:(?:one is|it'?s?|is|my|the|our|full|complete|new|correct|right|actual|address|addr|delivery|deliver|change|update|updated|to|please|sorry|yes|haan|this|sahi|poora|pura|naya|mera|hamara|yeh|ye|pata|hai|galat|wrong|not|yahan|at|पता|सही|पूरा|नया|मेरा|है|यह|गलत|ग़लत|முகவரி|சரியான|என்|புதிய|தவறு)(?![\p{L}\p{M}\p{N}'])|no(?! ?\d)(?!\p{L})|[:\-\s])+/iu;
const CITIES: Record<string, string> = {
  mumbai: 'Mumbai', bombay: 'Mumbai', delhi: 'Delhi', 'new delhi': 'Delhi', bengaluru: 'Bengaluru', bangalore: 'Bengaluru',
  pune: 'Pune', lucknow: 'Lucknow', patna: 'Patna', jaipur: 'Jaipur', hyderabad: 'Hyderabad', chennai: 'Chennai', madras: 'Chennai', coimbatore: 'Coimbatore',
};
const CITY_BY_PIN: Record<string, string> = {
  400: 'Mumbai', 110: 'Delhi', 560: 'Bengaluru', 411: 'Pune', 226: 'Lucknow', 800: 'Patna', 302: 'Jaipur', 500: 'Hyderabad', 600: 'Chennai', 641: 'Coimbatore',
};
export const cityForPincode = (pincode: string): string | undefined => CITY_BY_PIN[pincode.slice(0, 3)];

const clean = (s: string) => s.replace(/\s+/g, ' ').replace(/^[\s,:;.\-]+|[\s,:;.\-]+$/g, '');
/** "Please note it down" after an address is not part of the address. */
const FILLER = matcher('(?:likh|note kar) (?:lo|lijiye|do)|note (?:it|this)(?: down)?|लिख (?:लो|लीजिए)');
const isIntent = matcher("yes|no|ok|okay|haan|nahi|cancel|return|wait|stop|don't|dont|kya|why|what|who|हाँ|हां|नहीं|रद्द", 'ஆம்|இல்லை|ரத்து|\\?');

export function parseAddress(input: string, context: AddressContext): AddressResult {
  const spans: string[] = [];
  const out: AddressResult = { rest: '', spans };
  let text = input.replace(PHONE, (m) => { spans.push(m); return ' '; })
    .replace(/\b(h|d|no|st|rd|opp|apt|dr|mr|mrs|nr|bldg|pvt)\.\s*/gi, '$1 ');

  // 1. Pincode. Wrong lengths are kept so we can tell the customer about them.
  const label = "(?:pin ?code|pin|postal code|zip|पिन ?कोड|पिन|பின் ?கோடு|பின்)(?: ?(?:number|no|is|hai|है|:|-))*";
  const pin = text.match(new RegExp(`${label} ?(\\d[\\d ]{1,7}\\d)(?!\\d)`, 'iu'))
    ?? text.match(/(?<![\d/-])(\d{3} \d{3}|\d{6})(?![\d/])/)
    ?? (context.collecting ? text.match(/(?<![\d/-])(\d{5}|\d{7})(?![\d/])/) : null)
    ?? (context.expect === 'pincode' ? text.match(/(?<!\d)(\d{3,8})(?!\d)/) : null);
  if (pin) {
    out.pincode = pin[1]!.replace(/ /g, '');
    spans.push(pin[1]!);
    text = text.replace(pin[0], ',').replace(new RegExp(`${label}(?=\\s*(?:,|$))`, 'iu'), '');
  }
  if (!context.collecting && !pin && !(MARKER.test(text) && /\d/.test(text)) && !/landmark/i.test(text)) return { ...out, rest: text };

  // 2. Landmark.
  const takeLandmark = (whole: string, name: string, prefix = '') => {
    name = clean(name.split(/(?<!\p{L})(?:please|deliver|come|tomorrow|today|thanks|kal|aaj)(?!\p{L})/iu)[0]!);
    if (!name) return;
    out.landmark = prefix + name;
    spans.push(name);
    text = text.replace(whole, ',');
  };
  if (/no landmark|landmark (?:nahi|nahin|nhi|none|not)|लैंडमार्क नहीं|கிடையாது/i.test(text)) {
    out.landmark = NO_LANDMARK;
    text = text.replace(/no landmark|landmark (?:nahi|nahin|nhi|none|not)(?: hai)?/i, ',');
  }
  const named = !out.landmark && text.match(/(?:landmark|लैंडमार्क|லேண்ட்மார்க்)(?: ?(?:is|hai|है|:|-))* ?([^,.;।\n]+)/iu);
  const after = !out.landmark && !named && text.match(/([^,.;।\n]+?) (?:(ke (?:paas|pass|pas|bagal|nazdeek|najdik)(?: (?:mein|me))?(?!\p{L})|के (?:पास|बगल|नज़दीक|नजदीक)(?: में)?|அருகில்|பக்கத்தில்)|(ke (?:samne|saamne)|के सामने|எதிரில்)|(ke (?:peeche|piche|pichhe)|के पीछे|பின்னால்))/iu);
  const before = !out.landmark && !named && !after && text.match(/(?<!\p{L})(near(?: to|by)?|next to|beside|close to|opposite|opp|behind|in front of) ([^,.;।\n]+)/iu);
  if (named) takeLandmark(named[0], named[1]!.replace(/^near /i, ''));
  else if (after) {
    // "Flat 302 Shanti Apts SBI ATM ke paas" without commas: the landmark follows the last number.
    const name = after[1]!.replace(/^.*\d\S*\s+/, '').replace(LEAD_IN, '');
    takeLandmark(after[0].slice(after[1]!.length - name.length), name, after[3] ? 'Opposite ' : after[4] ? 'Behind ' : '');
  } else if (before) {
    const word = before[1]!.toLowerCase();
    takeLandmark(before[0], before[2]!, word.startsWith('opp') || word.startsWith('in front') ? 'Opposite ' : word === 'behind' ? 'Behind ' : '');
  }

  // 3. House and street: from the first part with a house number to the end of that list.
  const today = '2026-01-01'; // Only used to notice that a part talks about time.
  const aboutTime = (s: string) => { const t = parseSchedule(s.replace(/\d+[/-]\d+/g, ''), today); return Boolean(t.date || t.slot); };
  const rest: string[] = [];
  for (const sentence of text.split(/[;।!?\n]|\.(?!\d)/)) {
    const run: string[] = [];
    for (const raw of sentence.split(',')) {
      const part = clean(clean(raw).replace(LEAD_IN, ''));
      if (!part) { if (clean(raw)) rest.push(raw); continue; }
      const city = CITIES[part.toLowerCase()];
      if (city) { out.city = city; continue; }
      const hasNumber = /\d/.test(part), marked = MARKER.test(part);
      const starts = hasNumber && (marked || context.collecting) && !aboutTime(part);
      const continues = run.length > 0 && !aboutTime(part) && !isIntent.test(part) && !FILLER.test(part) && part.split(' ').length <= 6;
      if (starts || continues) run.push(part); else rest.push(raw);
    }
    const line = run.join(', ');
    if (line.length > (out.line1?.length ?? 0)) { out.line1 = line; spans.push(...run); }
  }
  out.rest = rest.join(', ').trim();

  // 4. A bare reply to "what is the landmark?" or "what is the house number?".
  const reply = clean(out.rest.replace(LEAD_IN, ''));
  if (reply && !aboutTime(reply) && !isIntent.test(reply)) {
    if (context.expect === 'landmark' && !out.landmark) out.landmark = reply;
    else if (context.expect === 'line1' && !out.line1 && reply.split(' ').length > 1) out.line1 = reply;
    else return out;
    spans.push(reply);
    out.rest = '';
  }
  return out;
}

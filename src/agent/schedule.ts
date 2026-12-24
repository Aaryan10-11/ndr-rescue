import type { Slot } from '../tms/types.ts';
import { addDays, SLOTS, weekday } from './dates.ts';
import { matcher } from './words.ts';

export interface Schedule { date?: string; slot?: Slot }

const NEGATIVE = matcher("not|no|never|cannot|cant|wont|don't|dont|can't|won't|isn't|avoid|busy|unavailable|nahi|nahin|nhi|nai|mat|नहीं|मत|ना|illai|illa|vendam|venam", 'வேண்டாம்|முடியாது|இல்லை|out of (?:town|station)');
const PAST = matcher('was|were|yesterday|missed|tha|thi|thaa|gaya|gayi|aaya|aaye|था|थी|थे|गया|आया|आए', 'நேற்று');

const SLOT_WORDS: [Slot, RegExp][] = [
  ['morning', matcher('before (?:noon|lunch)|(?:dopahar|lunch) se pehle|morning|subah|subha|savere|सुबह|सवेरे|kaalai|kalai', 'காலை')],
  ['afternoon', matcher('(?:after|post) lunch|lunch ke baad|afternoon|noon|dopahar|dophar|dupahar|दोपहर|madhiyam|mathiyam', 'மதிய|பிற்பகல்')],
  ['evening', matcher('evening|eve|shaam|(?:sham|shyam)(?! (?:nagar|vihar|colony|marg|kunj|road|street|gali|bhavan|apartments?|residency|enclave|lal|sundar))|sa+yan(?:galam|dh?iram|th?iram)|शाम|रात|night|tonight|raat|maalai|malai', 'மாலை|இரவு|சாயங்கால|சாயந்திர|சாயந்தர')],
];
const ANY_SLOT = matcher("any ?time|whenever|kabhi bhi|kisi bhi (?:time|samay)|कभी भी|किसी भी समय|eppo venalum", 'எப்போது வேண்டுமானாலும்|எந்த நேரமும்');

const WEEKDAYS: RegExp[] = [
  matcher('sunday|ravivar|raviwar|itvaar|itwar|रविवार|इतवार', 'ஞாயிறு|ஞாயிற்று'),
  matcher('monday|mon|somvar|somwar|सोमवार', 'திங்கள்|திங்கட்'),
  matcher('tuesday|tue|tues|mangalvar|mangalwar|मंगलवार', 'செவ்வாய்'),
  matcher('wednesday|wed|budhvar|budhwar|बुधवार', 'புதன்'),
  matcher('thursday|thu|thurs|guruvar|guruwar|veervar|गुरुवार|वीरवार', 'வியாழ'),
  matcher('friday|fri|shukravar|shukrawar|शुक्रवार', 'வெள்ளி'),
  matcher('saturday|sat|sh?ani[vw]aa?r|शनिवार', 'சனி'),
];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const COUNT: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, ek: 1, do: 2, teen: 3, char: 4, 'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4 };

const DAY_AFTER = matcher('day after(?: tomorrow| tmrw)?|overmorrow|parso|parson|parsoon|परसों|परसो|na+lai(?:k?ku)? maru ?na+l', 'நாளை ?மறு|நாளைக்கு ?மறு|மறுநாள்|நாளன்னைக்கு');
const TOMORROW = matcher('tomorrow|tomorow|tommorow|tommorrow|tmrw|tmr|2moro|kal|kl|कल|na+lai(?:k?ku)?|na+laikku', 'நாளை');
const TODAY = matcher('today|tonight|aaj|आज|indru|innaik?ku', 'இன்று|இன்றே|இன்னைக்கு');

const DAY_WORD = 'kal|aaj|parso|subah|shaam|sham|dopahar|raat|कल|आज|परसों|सुबह|शाम|दोपहर|naalaikku|naalai|நாளை|இன்று|காலை|மாலை';
const RULED_OUT = new RegExp(`((?<!\\p{L})(?:${DAY_WORD}) (?:ko |को )?(?:nahi|nahin|nhi|नहीं|vendam|illa|வேண்டாம்|இல்லை)) (?=\\S)`, 'giu');

function findDate(clause: string, today: string): string | undefined {
  const inDays = clause.match(/(\d|[\p{L}\p{M}]+) (?:days?|din|दिन|நாள்|நாட்கள்)(?: later| from now| baad| ke baad| के बाद| बाद|களில்|கழித்து)?/iu);
  const count = inDays && (Number(inDays[1]) || COUNT[inDays[1]!.toLowerCase()]);
  if (count) return addDays(today, count);
  if (DAY_AFTER.test(clause)) return addDays(today, 2);
  if (TOMORROW.test(clause) && !(PAST.test(clause) && /(?<!\p{L})kal(?!\p{L})|कल/iu.test(clause))) return addDays(today, 1);
  if (TODAY.test(clause)) return today;

  const month = MONTHS.join('|');
  const named = clause.match(new RegExp(`(\\d{1,2})(?:st|nd|rd|th)? ?(?:of )?(${month})[a-z]*|(${month})[a-z]* (\\d{1,2})(?:st|nd|rd|th)?(?!\\d)`, 'i'));
  const numeric = clause.match(/(?<!\d)(\d{1,2})[/-](\d{1,2})(?!\d)/);
  const dayOnly = clause.match(/(?<!\d)(\d{1,2})(?:(?:st|nd|rd|th)? ?(?:tarikh|tareekh|तारीख|தேதி|ஆம் தேதி)|(?:st|nd|rd|th)(?= ko| morning| afternoon| evening|$))/iu);
  const day = Number(named?.[1] ?? named?.[4] ?? numeric?.[1] ?? dayOnly?.[1]);
  if (day >= 1 && day <= 31) {
    const monthName = (named?.[2] ?? named?.[3])?.toLowerCase();
    const wantedMonth = monthName ? MONTHS.indexOf(monthName) + 1 : numeric ? Number(numeric[2]) : undefined;
    for (let i = 0; i < 366; i++) {
      const date = addDays(today, i);
      if (Number(date.slice(8)) === day && (!wantedMonth || Number(date.slice(5, 7)) === wantedMonth)) return date;
    }
  }
  const wanted = WEEKDAYS.findIndex((re) => re.test(clause));
  return wanted < 0 ? undefined : addDays(today, (wanted - weekday(today) + 7) % 7);
}

function findSlot(clause: string): Slot | undefined {
  const named = SLOT_WORDS.find(([, re]) => re.test(clause));
  if (named) return named[0];
  const time = clause.match(/(?<!\d)(\d{1,2})(?:[:.]\d\d)? ?(am|pm|a\.m|p\.m|baje|बजे|மணி|o'?clock)/iu)
    ?? clause.match(/\b(?:after|before|by|around|at) (\d{1,2})(?!\d|\/|-|st|nd|rd|th)/i);
  if (!time) return ANY_SLOT.test(clause) ? SLOTS[0] : undefined;
  let hour = Number(time[1]);
  // "7 baje ke baad" or "after 7" means after work, not breakfast.
  if (hour >= 7 && hour <= 8 && !/^a/i.test(time[2] ?? '') && /after \d|ke baad|के बाद|பிறகு|மேல்/iu.test(clause)) return 'evening';
  const half = time[2]?.toLowerCase() ?? '';
  if (half.startsWith('p') ? hour < 12 : !half.startsWith('a') && hour < 7) hour += 12;
  return hour > 23 ? undefined : hour < 12 ? 'morning' : hour < 16 ? 'afternoon' : 'evening';
}

/**
 * Reads a delivery day and slot. Days the customer rules out ("not tomorrow") are skipped.
 * "Kal subah nahi, shaam ko" keeps tomorrow and takes the evening.
 */
export function parseSchedule(text: string, today: string): Schedule {
  const clauses = text
    .replace(/good (?:morning|afternoon|evening|night)/gi, ' ')
    // "not home tomorrow come on Saturday" -> two clauses, but "do not come" stays whole.
    .replace(/(?<!(?:not|don't|dont|never|can't|won't)(?: \S+)?) (?=(?:come|deliver|bring|send it)\b)/gi, ', ')
    // "kal nahi parso" -> "kal nahi, parso".
    .replace(RULED_OUT, '$1, ')
    .split(/[,;!?।\n]|\.(?!\d)|(?<!\p{L})(?:but|instead|lekin|magar|लेकिन|मगर)(?!\p{L})|ஆனால்/iu)
    .map((c) => c.trim().replace(/^(?:no|nahi|nahin|नहीं|actually) (?=\S)/i, '')).filter(Boolean);

  const result: Schedule = {};
  let refused: Schedule = {};
  for (const clause of clauses) {
    const date = findDate(clause, today), slot = findSlot(clause);
    if (NEGATIVE.test(clause)) { if (date || slot) refused = { date, slot }; continue; }
    if (date) result.date = date;
    if (slot) result.slot = slot;
  }
  if (!result.date && result.slot && refused.date && refused.slot) result.date = refused.date;
  return result;
}

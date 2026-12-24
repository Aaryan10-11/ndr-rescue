import type { Slot } from '../tms/types.ts';
import { parseAddress, type AddressContext, type AddressParts } from './address.ts';
import { parseSchedule } from './schedule.ts';
import { detectLanguage, matcher, normalise, type Language } from './words.ts';

/** What one customer message means. The agent decides what to do about it. */
export interface Meaning {
  language: Language;
  optOut: boolean; abuse: boolean; offTopic: boolean; discount: boolean; human: boolean;
  yes: boolean; no: boolean;
  wantsReturn: boolean; wantsPrepaid: boolean; wantsDelivery: boolean; addressIsFine: boolean;
  date?: string; slot?: Slot;
  address?: AddressParts;
}
/** `brand` matters because one brand is called Bewakoof, which is also an insult. */
export interface UnderstandContext extends AddressContext { language: Language; today: string; brand?: string }

const messaging = "messag\\w*|msgs?|texts?|texting|sms|contact\\w*|whatsapp\\w*|calls?|calling|bhejna|bhejo|bhej|sending|notification\\w*";
const OPT_OUT: RegExp[] = [
  // The word on its own, as the STOP keyword is meant to be used.
  /^(?:(?:please|pls|plz|ok|just) )?(?:stop|unsubscribe|opt ?out|स्टॉप|ஸ்டாப்)(?:[ .!]+(?:stop|please|pls|now|it|all|kar ?do|karo))*[ .!]*$/iu,
  /^STOP[.!,]/,
  matcher('unsubscribe|opt(?:ing)? ?(?:me )?out|remove my number|delete my number|block me'),
  matcher(`(?:stop|quit) (?:\\w+ ){0,2}?(?:${messaging})`),
  matcher(`(?:don't|dont|do not|never) (?:\\w+ )?(?:message|msg|text|contact|call|whatsapp)(?: (?:me|us|again|anymore))?`),
  matcher('(?:messages?|msgs?|sms|whatsapp) (?:\\w+ )?(?:band|bnd|bandh|mat|nahi)(?: \\w+)?|(?:message|msg) mat (?:karo|bhejo|bhejna|karna)|mat bhejo (?:message|msg)'),
  /(?:मैसेज|मेसेज|संदेश|एसएमएस)[^.।]*(?:बंद|मत|न भेज)|(?:बंद|मत) करो (?:मैसेज|संदेश)/u,
  /(?:செய்தி|மெசேஜ்|மெசேஜ)[^.]*(?:வேண்டாம்|நிறுத்த|அனுப்பாத)|(?:message|msg) (?:anuppa|panna)\w* ?(?:vendam|venam)/iu,
];

const ABUSE = matcher("idiots?|stupid|useless|bloody|bastards?|fuck\\w*|f\\*+k?\\w*|shit|asshole|moron\\w*|dumb|scam\\w*|fraud\\w*|thieves|worst|pathetic|go to hell|shut up|wasting my time|waste of time|bekaar|bekar|bewakoof|bewkoof|pagal|chor|kutt[ae]|kamin[ae]|saale|sala|harami|haramkhor|bakwas|madarchod|behenchod|bhenchod|mc|bc|chutiy\\w*|gadh[ae]|dimaag|dimag|pareshan|loosu|muttal|ghatiya|nikal(?:o)? (?:yahan|yaha) se",
  'बेकार|घटिया|बेवकूफ|बेवकूफ़|पागल|चोर|कुत्त|कमीन|साले|हराम|बकवास|परेशान|दिमाग|गधे|பயனற்ற|முட்டாள்|தொல்லை|திருட|நாய|மோசமான|வேஸ்ட்');
const OFF_TOPIC = matcher("cricket|match|matches|ipl|football|score|weather|mausam|joke|movies?|film|song|gaana|news|stock|election|recommend|suggest|recipe|poem|who won|capital of|girlfriend|love you|(?:good|accha|achha|best|which|kaunsa|naya|new) phone",
  'मैच|क्रिकेट|मौसम|चुटकुल|फिल्म|फ़िल्म|गाना|खबर|ख़बर|अच्छा फोन|अच्छा फ़ोन|மேட்ச்|கிரிக்கெட்|வானிலை|ஜோக்|படம்|பாடல்|நல்ல போன்|நல்ல ஃபோன்');
const DISCOUNT = matcher("discount\\w*|refund\\w*|cash ?back|% off|percent off|offer|coupon|free delivery|free|compensation|less price|kam karo|kam kar do|sasta|muft|paise wapas|paisa wapas|thallupadi",
  '\\d ?%|छूट|डिस्काउंट|रिफंड|रिफ़ंड|मुफ़्त|मुफ्त|पैसे वापस|कैशबैक|தள்ளுபடி|ரீஃபண்ட்|பணத்தை திருப்பி|இலவச');
const HUMAN = matcher("human|real person|customer (?:care|service|support)|supervisor|manager|representative|(?:speak|talk) (?:to|with) (?:someone|somebody|an? agent|a person|your team)|call me(?: back)?|kisi se baat|insaan|already paid|payment (?:ho gaya|done)|paid already",
  'इंसान|कस्टमर केयर|किसी से बात|मैनेजर|மனிதர்|மேலாளர்|பேச வேண்டும்|பேசணும்|கஸ்டமர் கேர்');

const RETURN = matcher("never ordered|(?:did not|didn't|didnt|haven't|havent|have not) (?:place|order|ordered|buy|make)\\w*|(?:not|isn't|isnt|wasn't|wasnt) (?:my order|ordered|mine)|cancel\\w*|return (?:it|this|the|my|kar\\w*)|return|(?:don't|dont|do not) (?:send|deliver|bring)(?: (?:it|this|the order|my order))?(?! (?:it )?back)|mat bhej\\w*|bhejna mat|send it back|take it back|(?:don't|dont|do not|no longer) (?:want|need)(?: \\w+)?|not (?:needed|interested|required)|refuse\\w*|(?:nahi|nahin|nhi) chahiye|chahiye (?:nahi|nahin|nhi)|(?:order|mangwaya|mangaya) (?:hi )?(?:nahi|nahin|nhi)|(?:nahi|nahin|nhi) (?:lena|leni|lunga|lungi)|rehne do|wapas (?:le|bhej|kar)\\w*|radd|stop (?:the |this |my )?(?:delivery|order)|vendam|venam|order panna(?:la|villai)",
  'नहीं चाहिए|नही चाहिए|वापस (?:ले|भेज|कर)|रद्द|कैंसल|कैंसिल|ऑर्डर (?:ही )?नहीं|(?:மறு|இனி|எனக்கு|இது)[^.,]*வேண்டாம்|^வேண்டாம்|ரத்து|கேன்சல்|திரு(?:ப்பி|ம்ப) (?:அனுப்பு|எடு)|தேவை ?(?:யில்லை|இல்லை|யில்ல|இல்ல)|என் ஆர்டர் (?:இல்ல|அல்ல)|ஆர்டர் செய்ய(?:வில்லை|வே)');
/** "Don't cancel" and "I don't want to return it" are the opposite of a return. */
const KEEP = matcher("(?:don't|dont|do not|never|not) (?:want to |wanna )?(?:cancel|return)\\w*(?: it)?|(?:cancel|return|wapas) (?:mat|nahi|nahin)(?: \\w+)?|galti se (?:cancel|return)(?: \\w+){0,2}|(?:cancel|return)\\w* (?:it )?by mistake|(?:don't|dont|do not) (?:send|take) (?:it |this )?back", '(?:रद्द|कैंसल|कैंसिल|वापस) (?:मत|नहीं)|(?:ரத்து செய்ய|கேன்சல் (?:செய்ய|பண்ண)) ?(?:வேண்டாம்|வேணாம்)|கேன்சல் பண்ணாதீங்க');
const PREPAID = matcher("upi|g ?pay|google pay|phone ?pe|paytm|prepaid|pay(?:ing)? (?:now|online|digitally|by card)|pay|payment link|online|net ?banking|(?:by|credit|debit) card|link bhej\\w*",
  'ऑनलाइन|यूपीआई|(?:गूगल|जी|फ़ोन|फोन) ?पे(?![\\p{L}\\p{M}])|पेटीएम|भुगतान|पेमेंट|ஆன்லைன்|யுபிஐ|செலுத்த|லிங்க் ?அனுப்பு|(?:ஜி|கூகுள்|போன்|ஃபோன்) ?பே(?![\\p{L}\\p{M}])|பேடிஎம்');
const NOT_PREPAID = matcher("(?:not|don't|dont|can't|cant|cannot|no|won't) (?:\\w+ ){0,3}?(?:online|upi|prepaid|pay now)|(?:online|upi|prepaid) (?:\\w+ ){0,2}?(?:nahi|nahin|mat|not)|cash (?:hi|only|on delivery|dunga|dungi|ready|se|de)|pay(?:ing)? (?:in |by |with )?cash|(?:in|by|with|have) (?:the )?cash|cod",
  'ऑनलाइन नहीं|कैश ही|नकद (?:ही|दूँगा|दूंगा|दे)|ஆன்லைன் வேண்டாம்|பணமாக');
const DELIVER = matcher("(?:i )?want it|need it|i want|still want|deliver\\w*|re-?deliver\\w*|send it|bring it|try again|chahiye|bhej (?:do|dena|dijiye)|bhejo|aa jao|de do|le lunga|le lungi|venum|vendum|anuppunga",
  'चाहिए|भेज|आ जा|दे दीजिए|வேண்டும்|வேணும்|அனுப்பு|வாருங்கள்|வாங்க');
const ADDRESS_FINE = matcher("address (?:is |was )?(?:correct|right|fine|ok|same)|same address|correct address|address (?:sahi|theek|thik|wahi|same) ?(?:hai|h)?", 'पता (?:सही|ठीक|वही)|முகவரி சரி');

const YES = matcher("yes|yeah|yep|yup|ya|ok|okay|okey|k|correct|right|sure|confirm\\w*|perfect|fine|good|done|agreed|no (?:problem|issues?)|haan|han|haa|ha|hn|hanji|ji|sahi|theek|thik|bilkul|pakka|kar ?do|हाँ|हां|हा|जी|सही|ठीक|बिल्कुल|aama|aamaa|seri|sari|ஆம்|ஆமா|ஆமாம்|ஆமாங்க|சரி|சரிங்க|சரிதான்|ஓகே|ஓக்கே|ओके", '👍|✅|👌');
const NO = matcher("no|nope|nah|not (?:correct|right|ok|okay|sure)|incorrect|wrong|nahi|nahin|nhi|na|galat|नहीं|नही|ना|गलत|ग़लत|illai|illa|thappu|இல்லை|தவறு", '👎|❌');

export function understandWithRules(message: string, context: UnderstandContext): Meaning {
  const text = normalise(message);
  const optOut = isOptOut(text);
  const address = parseAddress(text, context);
  const { rest } = address;
  const parts: AddressParts = {
    ...(address.line1 && { line1: address.line1 }), ...(address.landmark && { landmark: address.landmark }),
    ...(address.pincode && { pincode: address.pincode }), ...(address.city && { city: address.city }),
  };
  const hasAddress = Boolean(parts.line1 || parts.landmark || parts.pincode);
  const { date, slot } = parseSchedule(rest, context.today);
  const words = rest.replace(KEEP, ' ');
  const keeps = KEEP.test(rest);
  // "Not tomorrow" uses the same Tamil and Hindi words as "not wanted".
  const wantsReturn = RETURN.test(words) && !date && !slot;
  // "I did not have cash" is not a wish to pay cash.
  const payment = rest.replace(/\b(?:not|n't|dont|didnt|no|without) (?:\w+ ){0,2}cash\b[ .,!]*/gi, '; ').replace(/n't have cash\b/gi, ';');
  const wantsCash = NOT_PREPAID.test(payment);
  const wantsPrepaid = PREPAID.test(payment) && !wantsCash;
  const no = NO.test(rest.replace(/no (?:problem|issues?)/gi, 'ok')) && !hasAddress;
  return {
    language: detectLanguage(text.replace(/\bSTOP\b/g, ''), context.language),
    optOut,
    abuse: ABUSE.test(context.brand ? rest.replace(new RegExp(context.brand, 'gi'), ' ') : rest),
    offTopic: OFF_TOPIC.test(rest),
    discount: DISCOUNT.test(rest),
    human: HUMAN.test(rest),
    yes: YES.test(rest) && !no,
    no,
    wantsReturn,
    wantsPrepaid,
    wantsDelivery: keeps || (DELIVER.test(rest) && !wantsReturn && !no) || wantsCash,
    addressIsFine: ADDRESS_FINE.test(rest) && !hasAddress,
    ...(date && { date }), ...(slot && { slot }),
    ...(hasAddress && { address: parts }),
  };
}

/** Checked in code before anything else, so a STOP never depends on the AI. */
export function isOptOut(message: string): boolean {
  const text = normalise(message);
  // "Call me tomorrow, don't call today" is about timing, not about opting out.
  return OPT_OUT.some((re) => re.test(text)) && !/don'?t call (?:today|now|before|in the|after|at)/i.test(text);
}

/** Short replies the rules read reliably, so no AI call is needed. */
export const isPlainYesNo = (text: string, m: Meaning) =>
  (m.yes || m.no) && normalise(text).split(' ').length <= 4 && !m.date && !m.slot && !m.address
  && !m.wantsReturn && !m.wantsPrepaid && !m.discount && !m.abuse;

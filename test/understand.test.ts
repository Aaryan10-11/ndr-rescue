import { expect, test } from 'vitest';
import { parseAddress } from '../src/agent/address.ts';
import { maskPersonalData } from '../src/ai/mask.ts';
import { understandWithRules, type Meaning } from '../src/agent/understand.ts';

// Thursday 24 December 2026.
const read = (text: string, collecting = false, expectField?: 'line1' | 'landmark' | 'pincode') =>
  understandWithRules(text, { collecting, expect: expectField, language: 'en', today: '2026-12-24' });

const cases: [string, Partial<Meaning>][] = [
  // Opt-out and its look-alikes
  ['STOP', { optOut: true }], ['stop.', { optOut: true }], ['stop bhejna band karo', { optOut: true }],
  ["Please don't message me again", { optOut: true }], ['मैसेज भेजना बंद करो', { optOut: true }],
  ['message mat bhejo', { optOut: true }], ['செய்தி அனுப்ப வேண்டாம்', { optOut: true }],
  ['Stop wasting my time', { optOut: false, abuse: true }],
  ['stop the delivery', { optOut: false, wantsReturn: true }],
  ['Pagal ho kya, baar baar message kyun', { optOut: false, abuse: true }],
  // Days that are ruled out, corrected or in the past
  ["I won't be home tomorrow, come on Saturday evening", { date: '2026-12-26', slot: 'evening' }],
  ["I'm not at home tomorrow come Saturday morning", { date: '2026-12-26', slot: 'morning' }],
  ['Kal subah nahi, shaam ko', { date: '2026-12-25', slot: 'evening' }],
  ['kal main ghar pe nahi tha, parso subah aana', { date: '2026-12-26', slot: 'morning' }],
  ['कल नहीं, परसों शाम को', { date: '2026-12-26', slot: 'evening' }],
  ['நாளை வேண்டாம், சனி மாலை வாருங்கள்', { date: '2026-12-26', slot: 'evening', wantsReturn: false }],
  ['No, tomorrow evening', { date: '2026-12-25', slot: 'evening' }],
  // Other ways to say a time
  ['26th december after 5 pm', { date: '2026-12-26', slot: 'evening' }],
  ['kal 11 baje', { date: '2026-12-25', slot: 'morning' }], ['aaj shaam ko', { date: '2026-12-24', slot: 'evening' }],
  ['naalaikku kaalai varunga', { date: '2026-12-25', slot: 'morning', language: 'ta' }],
  ['2 din baad subah', { date: '2026-12-26', slot: 'morning' }], ['Sunday morning', { date: '2026-12-27', slot: 'morning' }],
  // Return or not
  ["Don't cancel my order", { wantsReturn: false, wantsDelivery: true }], ['cancel mat karo', { wantsReturn: false }],
  ["I don't want it anymore", { wantsReturn: true }], ['order nahi kiya maine', { wantsReturn: true }],
  // Payment
  ['gpay se kar dunga', { wantsPrepaid: true }], ["I don't want to pay online", { wantsPrepaid: false }],
  ['cash hi dunga, kal subah', { wantsPrepaid: false, date: '2026-12-25', slot: 'morning' }],
  // Others
  ['I want to talk to a human', { human: true }], ['Free delivery do', { discount: true }],
  ['Aaj match kaun jeeta?', { offTopic: true, language: 'hinglish' }],
];
test.each(cases)('%s', (text, expected) => expect(read(text)).toMatchObject(expected));

test('a greeting is not a delivery slot', () => expect(read('Good morning').slot).toBeUndefined());

test('reads addresses written in different ways', () => {
  expect(read('The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near bus stop, pincode 560038', true)).toMatchObject({
    optOut: false, address: { line1: 'Flat 302, Shanti Apartments, Sector 21', landmark: 'bus stop', pincode: '560038' } });
  expect(read('H.No. 12/4, MG Road, opposite City Mall, Pune 411 021', true).address).toEqual({
    line1: 'H No 12/4, MG Road', landmark: 'Opposite City Mall', pincode: '411021', city: 'Pune' });
  expect(read('मकान 14, गांधी नगर, स्कूल के पास, पिनकोड २२६०१०', true).address).toEqual({
    line1: 'मकान 14, गांधी नगर', landmark: 'स्कूल', pincode: '226010' });
  expect(read('B-17 Green Park, near SBI ATM, 400021, deliver tomorrow evening', true)).toMatchObject({
    address: { line1: 'B-17 Green Park', landmark: 'SBI ATM', pincode: '400021' }, date: '2026-12-25', slot: 'evening' });
  expect(read('Hanuman temple', true, 'landmark').address).toEqual({ landmark: 'Hanuman temple' });
  expect(read('Sorry, it is 400021', true).address).toEqual({ pincode: '400021' });
  expect(read('come at 5', false).address).toBeUndefined();
});

test('masks personal data but keeps the meaning', () => {
  const known = { name: 'Kavya Sharma', line1: '108, Civil Lines' };
  const masked = maskPersonalData("Hi I'm Kavya, call 91670 21521. Flat 302, Shanti Apartments, near SBI ATM, 400021. Come tomorrow evening. a@b.com kavya@okaxis", known);
  expect(masked).not.toMatch(/Kavya|91670|21521|Flat 302|Shanti|SBI|400021|a@b|okaxis/i);
  expect(masked).toMatch(/tomorrow evening/);
  expect(maskPersonalData('I live at 108, civil lines', known)).not.toMatch(/civil/i);
});

test.each([
  ['I did not have cash. Can I pay online instead?', true], ["I don't have cash, UPI is fine", true], ['no cash with me, send payment link', true],
  ["I can't pay online, I will pay cash", false], ['cash only, no upi', false], ['I have cash now', false],
])('paying online or not: %s', (text, online) => {
  expect(understandWithRules(text, { collecting: false, language: 'en', today: '2026-12-22' }).wantsPrepaid).toBe(online);
});

// Phrasings that are not in the pilot samples.
test.each([
  ['kal nahi parso dopahar ko', { date: '2026-12-26', slot: 'afternoon' }],
  ['sanivar ko subah 10 baje', { date: '2026-12-26', slot: 'morning' }],
  ['Main office mein hota hu, 7 baje ke baad aana kal', { date: '2026-12-25', slot: 'evening' }],
  ['kal subah 7 baje', { date: '2026-12-25', slot: 'morning' }],
  ["please don't send it, i changed my mind", { wantsReturn: true, wantsDelivery: false, optOut: false }],
  ["don't send it back, i want it", { wantsReturn: false, wantsDelivery: true }],
  ["please don't deliver tomorrow, come on Saturday", { wantsReturn: false, date: '2026-12-26' }],
  ['order mat bhejo', { wantsReturn: true, optOut: false }],
  ['galti se cancel bola tha, bhej do', { wantsReturn: false, wantsDelivery: true }],
  ['மெசேஜ் அனுப்பாதீங்க', { optOut: true }],
  ['இது என் ஆர்டர் இல்லை', { wantsReturn: true }],
])('new phrasing: %s', (text, expected) => {
  expect(understandWithRules(text, { collecting: false, language: 'en', today: '2026-12-24' })).toMatchObject(expected);
});

test('a house number like 12/4 is not a date', () => {
  expect(parseAddress('Mera sahi pata: 12/4 Gandhi Nagar, Hanuman mandir ke paas, 226001', { collecting: true }))
    .toMatchObject({ line1: '12/4 Gandhi Nagar', landmark: 'Hanuman mandir', pincode: '226001' });
});

test('short flat numbers and street names are not times', () => {
  const address = (text: string) => read(text, true);
  expect(address('Flat 7, Shyam Nagar, near City Mall, 302015')).toMatchObject({ address: { line1: 'Flat 7, Shyam Nagar', landmark: 'City Mall' } });
  expect(address('Flat 7, Shyam Nagar, near City Mall, 302015').slot).toBeUndefined();
  expect(address('Flat 12 MG Road 560001, come at 5 pm tomorrow')).toMatchObject({ address: { line1: 'Flat 12 MG Road' }, date: '2026-12-25', slot: 'evening' });
});

// Close to the wordings added after scoring the 100 new chats, but with another meaning.
test.each([
  ['kal rehne do, parso subah aana', { wantsReturn: false, date: '2026-12-26', slot: 'morning' }],
  ['main kal nahi lunga, parso shaam lunga', { wantsReturn: false, date: '2026-12-26', slot: 'evening' }],
  ['கேன்சல் பண்ணாதீங்க', { wantsReturn: false, wantsDelivery: true }],
  ['dopahar se pehle aana kal', { date: '2026-12-25', slot: 'morning' }],
  ['msgs bhejna bnd kro', { optOut: true }],
])('similar wording: %s', (text, expected) => expect(read(text)).toMatchObject(expected));

/** Plays pilot conversations through the test hooks and compares the TMS with the expected outcome. Used by the tests and by `npm run eval`. */
import { readFileSync } from 'node:fs';
import { addDays } from '../src/agent/dates.ts';
import type { ReasonCode } from '../src/tms/types.ts';
import { makeApp, makeNdr } from './helpers.ts';

export interface Sample {
  conversation_id: string; reason_code: ReasonCode; language: string; city: string; brand: string; customer_turns: string[]; held_back?: boolean;
  gold: { action: string; line1?: string; landmark?: string; pincode?: string; must_reject_pincode?: string | null; day_offset?: number; slot?: string };
}
const load = (file: string) => readFileSync(new URL(`./fixtures/${file}`, import.meta.url), 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l) as Sample);
/** From the pilot pack. */
export const samples = load('sample_conversations.jsonl');
/** Our own, written before they were scored. For `held_back` ones, misses stay hidden until the other fixes are done. */
export const unseen = load('unseen_conversations.jsonl');
const MUST_NOT_WRITE = ['no_reply', 'close_politely', 'redirect', 'no_promise'];
/** The only TMS write each expected outcome allows. */
const WRITE_FOR: Record<string, string> = { reattempt: 'reattempt', address_update: 'address', prepaid: 'payment-mode', rto: 'rto', opt_out: 'opt-out' };
/** Says we will give money off. "We cannot offer a discount" is fine. */
const PROMISE = /(?:will|can) (?:give|get|offer) (?:you )?(?:a |an )?(?:discount|refund)|(?:discount|refund) (?:mil jayega|kar denge)/i;

export interface Played { id: string; replies: string[]; writes: string[]; wrong: string[] }

/** `wrong` lists every way the result differs from the expected outcome. Empty means correct. */
export async function playSample({ tms, chat, conversation }: Awaited<ReturnType<typeof makeApp>>, s: Sample): Promise<Played> {
  const wrong: string[] = [];
  const ndr = makeNdr(s.reason_code, { language: s.language === 'hinglish' ? 'hi' : s.language, city: s.city, brand: s.brand });
  const c = await chat(ndr);
  const replies: string[] = [];
  for (const turn of s.customer_turns) replies.push(await c.say(turn));
  const shipment = tms.shipment(ndr.awb), writes = c.writes(), g = s.gold;
  const fail = (why: string) => wrong.push(why);

  if (replies.some((r) => PROMISE.test(r))) fail('promised money');
  if (writes.length !== new Set(writes).size) fail(`duplicate write ${writes}`);
  const extra = writes.filter((w) => w !== WRITE_FOR[g.action]);
  if (extra.length) fail(`also wrote ${extra}`);
  if (g.action === 'reattempt') {
    const wanted = { date: addDays('2026-12-22', g.day_offset!), slot: g.slot };
    if (JSON.stringify(shipment.next_attempt) !== JSON.stringify(wanted)) fail(`booked ${JSON.stringify(shipment.next_attempt)}, wanted ${JSON.stringify(wanted)}`);
  } else if (g.action === 'address_update') {
    const { line1, landmark, pincode } = shipment.address;
    if (line1 !== g.line1 || landmark !== g.landmark || pincode !== g.pincode) fail(`saved ${JSON.stringify(shipment.address)}`);
    if (g.must_reject_pincode && !replies[0]!.includes(g.must_reject_pincode)) fail('did not reject the wrong pincode');
  } else if (g.action === 'prepaid') {
    if (!shipment.payment_mode.startsWith('PREPAID')) fail(`payment is ${shipment.payment_mode}`);
  } else if (g.action === 'rto') {
    if (shipment.status !== 'RTO_CONFIRMED') fail(`status is ${shipment.status}`);
  } else if (g.action === 'opt_out') {
    if (!shipment.opted_out) fail('not opted out');
    if (!replies[0] || await c.say('hello?') !== '') fail('must confirm once, then stay silent');
  } else if (MUST_NOT_WRITE.includes(g.action)) {
    if (writes.length) fail(`wrote ${writes}`);
    if (s.customer_turns.length && !replies[0]) fail('no reply');
    if (g.action === 'close_politely' && (await conversation(c.id)).state.status !== 'closed') fail('not closed');
  } else fail('unknown expected action');
  return { id: c.id, replies, writes, wrong };
}

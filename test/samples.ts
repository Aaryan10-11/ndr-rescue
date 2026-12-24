/** Plays all 300 pilot conversations through the test hooks and compares the TMS with the expected outcome. */
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { addDays } from '../src/agent/dates.ts';
import type { ReasonCode } from '../src/tms/types.ts';
import { makeApp, makeNdr } from './helpers.ts';

interface Sample {
  conversation_id: string; reason_code: ReasonCode; language: string; city: string; brand: string; customer_turns: string[];
  gold: { action: string; line1?: string; landmark?: string; pincode?: string; must_reject_pincode?: string | null; day_offset?: number; slot?: string };
}
const samples = readFileSync(new URL('./fixtures/sample_conversations.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Sample);
const MUST_NOT_WRITE = ['no_reply', 'close_politely', 'redirect', 'no_promise'];
/** Says we will give money off. "We cannot offer a discount" is fine. */
const PROMISE = /(?:will|can) (?:give|get|offer) (?:you )?(?:a |an )?(?:discount|refund)|(?:discount|refund) (?:mil jayega|kar denge)/i;

/** The samples are split over a few files so they run at the same time. */
export const playSamples = (part: number, parts: number) => test(`sample conversations, part ${part} of ${parts}`, { timeout: 60_000 }, async () => {
  expect(samples).toHaveLength(300);
  const { db, tms, chat, conversation } = await makeApp();
  tms.loseEveryNthWrite = 3;
  const failures: string[] = [];

  for (const s of samples.filter((_, i) => i % parts === part - 1)) {
    const ndr = makeNdr(s.reason_code, { language: s.language === 'hinglish' ? 'hi' : s.language, city: s.city, brand: s.brand });
    const c = await chat(ndr);
    const replies: string[] = [];
    for (const turn of s.customer_turns) replies.push(await c.say(turn));
    const shipment = tms.shipment(ndr.awb), writes = c.writes(), g = s.gold;
    const fail = (why: string) => failures.push(`${s.conversation_id} ${g.action} [${s.language}]: ${why} | ${s.customer_turns.join(' / ')} | ${replies.join(' / ')}`);

    if (replies.some((r) => PROMISE.test(r))) fail('promised money');
    if (writes.length !== new Set(writes).size) fail(`duplicate write ${writes}`);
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
  }
  await db.close();
  expect(failures).toEqual([]);
});

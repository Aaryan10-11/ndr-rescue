/** Checks the client against the real sandbox, including a deliberately lost response. */
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { migrate } from '../src/db/db.ts';
import { TmsClient } from '../src/tms/client.ts';
import { RateLimiter } from '../src/tms/rate-limiter.ts';
import { WriteBack } from '../src/tms/write-back.ts';

const baseUrl = process.env.TMS_BASE_URL, apiKey = process.env.TMS_API_KEY;
if (!baseUrl || !apiKey) throw new Error('Set TMS_BASE_URL and TMS_API_KEY in .env');

let loseNextWrite = false;
const lossyFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  if (loseNextWrite && init?.method === 'POST' && response.ok) {
    loseNextWrite = false;
    throw new TypeError('response lost on purpose');
  }
  return response;
};

const limiter = new RateLimiter();
const client = new TmsClient({
  baseUrl, apiKey, limiter, fetch: lossyFetch,
  log: (e) => console.log(`  ${e.method} ${e.route} #${e.attempt} ${e.result} ${e.ms}ms`),
});
const db = new PGlite();
await migrate(db);
const writeBack = new WriteBack(db, client, 'check');

async function createNdr(reason_code: string): Promise<{ awb: string; ndr_id: string }> {
  for (let i = 0; i < 6; i++) {
    await limiter.acquire();
    const response = await fetch(`${baseUrl}/v1/sandbox/ndr`, {
      method: 'POST', headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ reason_code, language: 'en', customer_name: 'Test User' }),
    });
    if (response.ok) return response.json() as Promise<{ awb: string; ndr_id: string }>;
    if (response.status === 429) limiter.pauseFor(Number(response.headers.get('retry-after') ?? 5) * 1000);
  }
  throw new Error('Could not create a sandbox NDR');
}

/** The next non-Sunday date in India. */
function nextDeliveryDate(): string {
  const india = new Date(Date.now() + 5.5 * 3_600_000);
  do india.setUTCDate(india.getUTCDate() + 1); while (india.getUTCDay() === 0);
  return india.toISOString().slice(0, 10);
}

const pages = client.listNdrs();
const first = (await pages.next()).value!, second = (await pages.next()).value!;
await pages.return(undefined);
assert.equal(new Set([...first, ...second].map((n) => n.ndr_id)).size, first.length + second.length);
console.log('PASS pagination: the first and last page, no event twice');

const { awb, ndr_id: ndrId } = await createNdr('ADDRESS_ISSUE');
const line1 = 'B-17, Green Park Extension';
assert.equal((await writeBack.execute({ ndrId, awb, decisionId: '1', command: { action: 'address', payload: { line1, landmark: 'SBI ATM', city: 'Mumbai', pincode: '400021' } } })).status, 'succeeded');

const booking = { ndrId, awb, decisionId: '2', command: { action: 'reattempt' as const, payload: { date: nextDeliveryDate(), slot: 'evening' as const } } };
loseNextWrite = true;
assert.equal((await writeBack.execute(booking)).status, 'succeeded');
assert.equal(loseNextWrite, false, 'the lost response was never triggered');
assert.equal((await writeBack.execute({ ...booking, decisionId: '3' })).status, 'conflict');

const shipment = await client.getShipment(awb);
assert.equal(shipment.address.line1, line1);
assert.deepEqual(shipment.next_attempt, { date: booking.command.payload.date, slot: 'evening' });
assert.equal(shipment.timeline.filter((e) => e.event === 'REATTEMPT_SCHEDULED').length, 1);
assert.equal((await client.getNdr(awb))?.status, 'closed');
console.log('PASS lost response: address updated, exactly one re-attempt booked, NDR closed');
await db.close();

import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { migrate } from '../src/db/db.ts';
import { TmsClient } from '../src/tms/client.ts';
import { WriteBack, type WriteRequest } from '../src/tms/write-back.ts';
import { FakeClock, FakeTms } from './helpers.ts';

let db: PGlite, tms: FakeTms, writeBack: WriteBack;
const start = () => new WriteBack(db, new TmsClient({ baseUrl: 'http://tms.test', apiKey: 'k', fetch: tms.fetch, clock: new FakeClock() }), 't1');
beforeAll(async () => { db = new PGlite(); await migrate(db); await migrate(db); });
beforeEach(async () => { await db.query('DELETE FROM tms_writes'); tms = new FakeTms(); writeBack = start(); });
afterAll(() => db.close());

const book = (date = '2026-12-25', decisionId = 'c1:1'): WriteRequest =>
  ({ ndrId: 'N1', awb: 'A1', decisionId, command: { action: 'reattempt', payload: { date, slot: 'evening' } } });

test('a lost response still books exactly once', async () => {
  tms.faults = ['lose-response', 'http500', 'lose-response'];
  expect(await writeBack.execute(book())).toMatchObject({ status: 'succeeded' });
  expect(tms.requests).toHaveLength(4);
  expect(new Set(tms.requests.map((r) => r.key)).size).toBe(1);
  expect(tms.timeline).toHaveLength(1);
});

test('the same confirmation delivered twice books once', async () => {
  await Promise.all([writeBack.execute(book()), writeBack.execute(book())]);
  await writeBack.execute(book());
  expect(tms.timeline).toHaveLength(1);
});

test('an outage after the write landed is finished after a restart, without a duplicate', async () => {
  tms.faults = Array(6).fill('lose-response');
  expect(await writeBack.execute(book())).toEqual({ status: 'pending' });
  writeBack = start();
  expect(await writeBack.resumePending()).toMatchObject([{ status: 'succeeded' }]);
  expect(await writeBack.resumePending()).toEqual([]);
  expect(tms.timeline).toHaveLength(1);
});

test('a second booking or a return after a booking is refused', async () => {
  await writeBack.execute(book());
  expect(await writeBack.execute(book('2026-12-26', 'c1:2'))).toEqual({ status: 'conflict' });
  const rto: WriteRequest = { ndrId: 'N1', awb: 'A1', decisionId: 'c1:3', command: { action: 'rto', payload: { reason: 'refused' } } };
  expect(await writeBack.execute(rto)).toEqual({ status: 'conflict' });
  expect(tms.timeline).toEqual([{ awb: 'A1', event: 'reattempt' }]);
});

test('two different bookings at the same moment: only one wins', async () => {
  const results = await Promise.all([writeBack.execute(book()), writeBack.execute(book('2026-12-26', 'c1:2'))]);
  expect(results.map((r) => r.status).sort()).toEqual(['conflict', 'succeeded']);
  expect(tms.timeline).toHaveLength(1);
});

test('a rejected address can be corrected, then a delivery booked', async () => {
  const address = (pincode: string, decisionId: string): WriteRequest => ({
    ndrId: 'N1', awb: 'A1', decisionId,
    command: { action: 'address', payload: { line1: 'B-17', landmark: 'SBI ATM', city: 'Mumbai', pincode } } });
  expect(await writeBack.execute(address('999999', 'c1:1'))).toEqual({ status: 'rejected', code: 'NOT_SERVICEABLE' });
  expect(await writeBack.execute(address('400021', 'c1:2'))).toMatchObject({ status: 'succeeded' });
  expect(await writeBack.execute(book('2026-12-25', 'c1:3'))).toMatchObject({ status: 'succeeded' });
  expect(tms.timeline.map((t) => t.event)).toEqual(['address', 'reattempt']);
});

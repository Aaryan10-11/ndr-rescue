import { expect, test } from 'vitest';
import { findAwb } from '../src/server/public-routes.ts';
import { makeApp, makeNdr } from './helpers.ts';

const MINUTE = 60_000;
const texts = async (t: Awaited<ReturnType<typeof makeApp>>) =>
  (await t.db.query<{ awb: string }>('SELECT c.awb FROM messages m JOIN conversations c ON c.id = m.conversation_id ORDER BY m.id')).rows.map((r) => r.awb);

test('polling twice contacts each customer once, newest failure first, and skips old and handled ones', async () => {
  const t = await makeApp({ now: '2026-12-22T08:00:00Z' });
  const older = makeNdr('COD_NOT_READY'), newer = makeNdr('ADDRESS_ISSUE'), old = makeNdr('ADDRESS_ISSUE'), handled = makeNdr('ADDRESS_ISSUE');
  newer.attempted_at = '2026-12-22T07:00:00.000Z';
  old.attempted_at = '2026-12-18T07:00:00.000Z';
  for (const ndr of [older, newer, old, handled]) t.tms.add(ndr);
  t.tms.shipment(handled.awb).next_attempt = { date: '2026-12-23', slot: 'morning' };
  expect(await t.jobs.poll()).toBe(4);
  await t.jobs.outreach();
  expect(await t.jobs.poll()).toBe(0);
  await t.jobs.outreach();
  expect(await texts(t)).toEqual([newer.awb, older.awb]);
});

test('the hourly cap holds, and 0 turns first messages off', async () => {
  const t = await makeApp({ config: { outreachPerHour: 2 } });
  for (let i = 0; i < 5; i++) t.tms.add(makeNdr('COD_NOT_READY'));
  await t.jobs.poll();
  await t.jobs.outreach();
  expect(await texts(t)).toHaveLength(2);
  t.clock.time += 61 * MINUTE;
  await t.jobs.outreach();
  expect(await texts(t)).toHaveLength(4);

  const off = await makeApp({ config: { outreachPerHour: 0 } });
  off.tms.add(makeNdr('COD_NOT_READY'));
  await off.jobs.poll();
  await off.jobs.outreach();
  expect(await texts(off)).toHaveLength(0);
});

test('nobody is messaged first at night', async () => {
  const t = await makeApp({ now: '2026-12-22T18:00:00Z' }); // 23:30 in India
  t.tms.add(makeNdr('COD_NOT_READY'));
  await t.jobs.poll();
  await t.jobs.outreach();
  expect(await texts(t)).toHaveLength(0);
});

test('a customer who opted out on one parcel is not contacted about the next one', async () => {
  const t = await makeApp();
  const first = makeNdr('COD_NOT_READY', { phone: '9000012345' });
  t.tms.add(first);
  const id = (await t.jobs.contact(first))!;
  await t.agent.receive(id, 'STOP');
  const second = makeNdr('ADDRESS_ISSUE', { phone: '9000012345' });
  t.tms.add(second);
  await t.jobs.contact(second);
  expect(await texts(t)).not.toContain(second.awb);
  expect(await t.events(second)).toEqual(['DELIVERY_FAILED', 'NOT_CONTACTED']);
});

test('one reminder after silence, then a person', async () => {
  const t = await makeApp();
  const ndr = makeNdr('COD_NOT_READY');
  t.tms.add(ndr);
  const id = (await t.jobs.contact(ndr))!;
  const step = async (minutes: number) => { t.clock.time += minutes * MINUTE; await t.jobs.followUp(); return (await t.events(ndr)).slice(1); };
  expect(await step(119)).toEqual([]);
  expect(await step(2)).toEqual(['REMINDER_SENT']);
  expect(await step(60)).toEqual(['REMINDER_SENT']);
  expect(await step(61)).toEqual(['REMINDER_SENT', 'SENT_TO_DESK']);
  expect(await step(500)).toEqual(['REMINDER_SENT', 'SENT_TO_DESK']);
  expect((await t.conversation(id)).needs_human).toMatch(/No reply/);
});

test('no reminder after a reply, after STOP, or while a person has the chat', async () => {
  const t = await makeApp();
  const [finished, stopped, taken] = [makeNdr('COD_NOT_READY'), makeNdr('COD_NOT_READY'), makeNdr('COD_NOT_READY')];
  const ids: string[] = [];
  for (const ndr of [finished, stopped, taken]) { t.tms.add(ndr); ids.push((await t.jobs.contact(ndr))!); }
  await t.agent.receive(ids[0]!, 'please cancel it, i do not want it');
  await t.agent.receive(ids[0]!, 'yes');
  await t.agent.receive(ids[1]!, 'STOP');
  await t.agent.takeOver(ids[2]!);
  t.clock.time += 125 * MINUTE;
  await t.jobs.followUp();
  for (const ndr of [finished, stopped, taken]) expect(await t.events(ndr)).not.toContain('REMINDER_SENT');
});

test('a write interrupted by an outage is finished later, once', async () => {
  const t = await makeApp();
  const ndr = makeNdr('CUSTOMER_REFUSED');
  t.tms.add(ndr);
  const id = (await t.jobs.contact(ndr))!;
  await t.agent.receive(id, 'cancel it');
  t.tms.faults = Array(20).fill('http500');
  await t.agent.receive(id, 'yes');
  expect((await t.conversation(id)).outcome).toBeNull();
  t.tms.faults = [];
  await t.jobs.finishWrites();
  await t.jobs.finishWrites();
  expect((await t.conversation(id)).outcome).toBe('rto');
  expect(t.tms.timeline.filter((e) => e.event === 'rto')).toHaveLength(1);
});

test('a webhook leads to a first message, and its contents are not trusted', async () => {
  const t = await makeApp();
  const ndr = makeNdr('COD_NOT_READY');
  t.tms.add(ndr);
  const post = (token: string, payload: object) => t.app.inject({ method: 'POST', url: `/api/webhooks/tms/${token}`, payload });
  expect((await post('wrong', { awb: ndr.awb })).statusCode).toBe(404);
  expect((await post('hook-token', { event: 'x', data: { awb: 'UNKNOWN1', brand: 'Fake' } })).statusCode).toBe(202);
  expect((await post('hook-token', { event: 'x', data: { awb: ndr.awb, brand: 'Fake' } })).statusCode).toBe(202);
  await expect.poll(() => texts(t), { timeout: 10_000 }).toEqual([ndr.awb]);
  expect((await t.db.query<any>('SELECT brand FROM ndrs')).rows).toEqual([{ brand: 'Plum' }]);
});

test('the AWB is found at any depth of a webhook body', () => {
  expect(findAwb({ a: { b: [{ awb: 'AWB123' }] } })).toBe('AWB123');
  expect(findAwb({ awb: '../../x' })).toBeNull();
  expect(findAwb('text')).toBeNull();
});

test('a feed too long for one run does not hold up first messages', async () => {
  const t = await makeApp({ config: { outreachPerHour: 1 } });
  for (let i = 0; i < 400; i++) t.tms.add(makeNdr('COD_NOT_READY'));
  const begin = t.clock.time, tmsFetch = t.tms.requests;
  expect(await t.jobs.poll(begin - 1)).toBe(50); // Already late: stops after one page.
  await t.jobs.outreach();
  expect(await texts(t)).toHaveLength(1);
  expect(tmsFetch.length).toBeLessThan(5);
});

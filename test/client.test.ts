import { expect, test } from 'vitest';
import { TmsClient } from '../src/tms/client.ts';
import { TmsRejected, TmsUnavailable } from '../src/tms/errors.ts';
import { FakeClock, FakeTms, makeNdr } from './helpers.ts';

function setup(ndrCount = 0) {
  const tms = new FakeTms(ndrCount), clock = new FakeClock(), logs: unknown[] = [];
  const client = new TmsClient({ baseUrl: 'http://tms.test', apiKey: 'secret-key', fetch: tms.fetch, clock, log: (e) => logs.push(e) });
  return { tms, clock, client, logs };
}
const address = { line1: 'B-17, Green Park', landmark: 'SBI ATM', city: 'Mumbai', pincode: '400021' };

test('reads all 2,000 events across pages, through failures', async () => {
  const { client, tms } = setup(2000);
  tms.faults = ['http500', 'garbled', 'lose-response'];
  const ids = new Set<string>();
  for await (const page of client.listNdrs()) for (const ndr of page) ids.add(ndr.ndr_id);
  expect(ids.size).toBe(2000);
  expect(tms.requests).toHaveLength(44);
});

test('finds new events in the second request, and misses none when others close meanwhile', async () => {
  const { client, tms } = setup();
  const all = Array.from({ length: 160 }, () => makeNdr('COD_NOT_READY'));
  for (const ndr of all) tms.add(ndr);
  const pages: string[][] = [];
  for await (const page of client.listNdrs()) {
    pages.push(page.map((n) => n.ndr_id));
    if (pages.length === 2) for (const closed of all.slice(0, 20)) tms.ndrs.delete(closed.awb);
  }
  expect(pages[1]).toContain(all.at(-1)!.ndr_id);
  expect(new Set(pages.flat()).size).toBe(160);
});

test('waits for Retry-After on a 429', async () => {
  const { client, tms, clock } = setup();
  tms.faults = ['http429'];
  const begin = clock.now();
  await client.write('A1', { action: 'opt-out', payload: {} }, 'k');
  expect(clock.now() - begin).toBeGreaterThanOrEqual(34_000);
});

test('does not retry a rejected request', async () => {
  const { client, tms } = setup();
  const write = client.write('A1', { action: 'address', payload: { ...address, pincode: '999999' } }, 'k');
  await expect(write).rejects.toMatchObject({ name: TmsRejected.name, code: 'NOT_SERVICEABLE' });
  expect(tms.requests).toHaveLength(1);
});

test('gives up after the maximum attempts', async () => {
  const { client, tms } = setup();
  tms.faults = Array(6).fill('http500');
  await expect(client.getShipment('A1')).rejects.toBeInstanceOf(TmsUnavailable);
  expect(tms.requests).toHaveLength(6);
});

test('logs contain no address, shipment number or key', async () => {
  const { client, tms, logs } = setup();
  tms.faults = ['http500'];
  await client.write('AWB777', { action: 'address', payload: address }, 'idem-1');
  expect(logs).toHaveLength(2);
  expect(JSON.stringify(logs)).not.toMatch(/Green Park|SBI|400021|AWB777|secret-key|idem-1/);
});

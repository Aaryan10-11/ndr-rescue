import { expect, test } from 'vitest';
import { makeApp, makeNdr } from './helpers.ts';

/** Logs in and returns a function that calls the console API. */
async function desk(t: Awaited<ReturnType<typeof makeApp>>) {
  const login = await t.app.inject({ method: 'POST', url: '/api/login', payload: { password: 'desk-password' } });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  return async (method: 'GET' | 'POST', path: string, payload?: object) => {
    const r = await t.app.inject({ method, url: `/api/console${path}`, headers: { cookie }, payload });
    return { status: r.statusCode, body: r.json() };
  };
}
async function setup(reason: Parameters<typeof makeNdr>[0] = 'COD_NOT_READY') {
  // Dates are checked against the real clock in the route, so the test uses it too.
  const t = await makeApp({ now: new Date().toISOString() }), ndr = makeNdr(reason);
  t.tms.add(ndr);
  const id = (await t.jobs.contact(ndr))!;
  return { t, ndr, id, call: await desk(t) };
}
/** Two days ahead, or three if that is a Sunday. */
const goodDate = () => {
  const day = (n: number) => new Date(Date.now() + 5.5 * 3_600_000 + n * 86_400_000);
  return (day(2).getUTCDay() === 0 ? day(3) : day(2)).toISOString().slice(0, 10);
};

test('the console needs the password, and the cookie cannot be forged', async () => {
  const { t, id } = await setup();
  for (const url of ['/api/console/conversations', `/api/console/conversations/${id}`, '/api/console/metrics']) {
    expect((await t.app.inject({ url })).statusCode).toBe(401);
    expect((await t.app.inject({ url, headers: { cookie: `ndr_console=${Date.now() + 1e9}.forged` } })).statusCode).toBe(401);
  }
  const attempt = (password: string) => t.app.inject({ method: 'POST', url: '/api/login', payload: { password } });
  for (let i = 0; i < 10; i++) expect((await attempt('guess')).statusCode).toBe(401);
  expect((await attempt('desk-password')).statusCode).toBe(429);
});

test('lists and filters conversations', async () => {
  const { t, call } = await setup();
  const other = makeNdr('ADDRESS_ISSUE', { brand: 'Boat', language: 'ta', city: 'Chennai' });
  other.customer.name = 'Kavin Raj';
  t.tms.add(other);
  await t.jobs.contact(other);
  const list = async (query: string) => (await call('GET', `/conversations${query}`)).body.rows.map((r: any) => r.awb);
  expect(await list('')).toHaveLength(2);
  for (const query of ['?reason=ADDRESS_ISSUE', '?brand=Boat', '?language=ta', '?search=kavin', `?search=${other.awb.toLowerCase()}`, '?reason=ADDRESS_ISSUE&status=waiting'])
    expect(await list(query)).toEqual([other.awb]);
  expect(await list('?status=rescued')).toEqual([]);
  expect(await list('?search=%25')).toEqual([]);
  expect((await call('GET', '/conversations?status=nonsense')).status).toBe(400);
});

test('the detail has the whole timeline and a masked phone number', async () => {
  const { t, ndr, id, call } = await setup('CUSTOMER_REFUSED');
  await t.agent.receive(id, 'cancel it');
  await t.agent.receive(id, 'yes');
  const { body } = await call('GET', `/conversations/${id}`);
  expect(body.timeline.map((e: any) => e.type)).toEqual(expect.arrayContaining(['DELIVERY_FAILED', 'AGENT_MESSAGE', 'CUSTOMER_MESSAGE', 'RTO_CONFIRMED']));
  expect(body.status).toBe('returned');
  expect(JSON.stringify(body)).not.toContain(ndr.customer.phone);
});

test('a person takes over, writes, books once, and the agent stays silent', async () => {
  const { t, ndr, id, call } = await setup();
  const path = `/conversations/${id}`;
  expect((await call('POST', `${path}/messages`, { text: 'Hello' })).status).toBe(409);
  expect((await call('POST', `${path}/outcome`, { action: 'rto' })).status).toBe(409);
  expect((await call('POST', `${path}/takeover`)).body.status).toBe('with_desk');
  expect(await t.agent.receive(id, 'cancel it')).toEqual([]);
  expect((await call('POST', `${path}/messages`, { text: 'Hello from the desk' })).body.messages.at(-1)).toMatchObject({ author: 'human' });

  expect((await call('POST', `${path}/outcome`, { action: 'reattempt', date: '2030-01-01', slot: 'morning' })).status).toBe(400);
  expect((await call('POST', `${path}/outcome`, { action: 'reattempt' })).status).toBe(400);
  t.tms.faults = ['lose-response'];
  const booked = await call('POST', `${path}/outcome`, { action: 'reattempt', date: goodDate(), slot: 'evening' });
  expect(booked).toMatchObject({ status: 200, body: { status: 'rescued' } });
  expect((await call('POST', `${path}/outcome`, { action: 'rto' })).status).toBe(409);
  expect(t.tms.timeline.filter((e) => e.awb === ndr.awb)).toHaveLength(1);
});

test('a desk booking made during an outage is finished later without a message from the agent', async () => {
  const { t, id, call } = await setup();
  await call('POST', `/conversations/${id}/takeover`);
  t.tms.faults = Array(20).fill('http500');
  expect((await call('POST', `/conversations/${id}/outcome`, { action: 'rto' })).status).toBe(200);
  t.tms.faults = [];
  const before = (await call('GET', `/conversations/${id}`)).body.messages.length;
  await t.jobs.finishWrites();
  const after = (await call('GET', `/conversations/${id}`)).body;
  expect(after.outcome).toBe('rto');
  expect(after.messages).toHaveLength(before);
});

test('the desk cannot message someone who opted out', async () => {
  const { t, id, call } = await setup();
  await call('POST', `/conversations/${id}/takeover`);
  await t.agent.receive(id, 'STOP');
  expect(await call('POST', `/conversations/${id}/messages`, { text: 'Hello' })).toMatchObject({ status: 409 });
});

test('metrics add up', async () => {
  const { t, id, call } = await setup('CUSTOMER_REFUSED');
  const second = makeNdr('COD_NOT_READY'), third = makeNdr('COD_NOT_READY');
  for (const ndr of [second, third]) { t.tms.add(ndr); }
  const booked = (await t.jobs.contact(second))!;
  await t.jobs.contact(third);
  await t.agent.receive(id, 'cancel it');
  await t.agent.receive(id, 'yes');
  await call('POST', `/conversations/${booked}/takeover`);
  t.clock.time += 30 * 60_000;
  await call('POST', `/conversations/${booked}/outcome`, { action: 'reattempt', date: goodDate(), slot: 'evening' });
  const { body } = await call('GET', '/metrics');
  expect(body).toMatchObject({ failures: 3, contacted: 3, resolved: 2, rescued: 1, returned: 1, opted_out: 0, desk: 0 });
  expect(body.chat_seconds).toBeCloseTo(900, 0);
  expect(body.cost_per_rescue).toBeCloseTo(5 * 0.115); // Three messages in the first chat, one in each of the others.
});

test('the customer chat shows no internal data and ignores a resent message', async () => {
  const { t, ndr, id } = await setup();
  const say = () => t.app.inject({ method: 'POST', url: `/api/chat/${id}/messages`, payload: { text: 'hello', client_id: 'm1' } });
  const first = (await say()).json(), again = (await say()).json();
  expect(again.messages).toHaveLength(first.messages.length);
  expect(Object.keys(first)).toEqual(['brand', 'messages']);
  expect(JSON.stringify(first)).not.toContain(ndr.customer.phone);
  expect((await t.app.inject({ url: '/api/chat/nope' })).statusCode).toBe(404);
});

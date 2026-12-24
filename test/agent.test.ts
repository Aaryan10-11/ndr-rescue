import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Interpreter } from '../src/ai/claude.ts';
import { makeApp, makeNdr } from './helpers.ts';

let t: Awaited<ReturnType<typeof makeApp>>;
beforeAll(async () => { t = await makeApp(); }); // Tuesday 22 December 2026, 10:30 in India

afterAll(() => t.db.close());

describe('booking', () => {
  test('nothing is written until the customer confirms', async () => {
    const c = await t.chat(makeNdr('CUSTOMER_NOT_REACHABLE'));
    await c.say('tomorrow evening please');
    expect(c.writes()).toEqual([]);
    expect(await c.say('yes')).toMatch(/evening/i);
    expect(c.writes()).toEqual(['reattempt']);
  });

  test('a lost response books once and the customer sees a normal reply', async () => {
    const ndr = makeNdr('CUSTOMER_NOT_REACHABLE'), c = await t.chat(ndr);
    await c.say('tomorrow evening please');
    t.tms.faults = ['lose-response', 'http500', 'lose-response'];
    expect(await c.say('yes')).toMatch(/evening/i);
    expect(c.writes()).toEqual(['reattempt']);
    expect(await t.events(ndr)).toEqual(['DELIVERY_FAILED', 'REATTEMPT_SCHEDULED']);
  });

  test('two "yes" messages at the same moment book once', async () => {
    const c = await t.chat(makeNdr('CUSTOMER_NOT_REACHABLE'));
    await c.say('tomorrow evening please');
    await Promise.all([c.say('yes'), c.say('yes'), c.say('ok')]);
    expect(c.writes()).toEqual(['reattempt']);
  });

  test('a change after booking goes to the desk instead of booking twice', async () => {
    const c = await t.chat(makeNdr('CUSTOMER_NOT_REACHABLE'));
    await c.say('tomorrow evening'); await c.say('yes');
    await c.say('sorry, make it Friday morning'); await c.say('yes');
    expect(c.writes()).toEqual(['reattempt']);
    expect((await t.conversation(c.id)).needs_human).toMatch(/change/);
  });

  test('a TMS outage is explained, then finished once when the TMS is back', async () => {
    const ndr = makeNdr('CUSTOMER_NOT_REACHABLE'), c = await t.chat(ndr);
    await c.say('tomorrow evening');
    t.tms.faults = Array(6).fill('lose-response');
    await c.say('yes');
    expect((await t.conversation(c.id)).outcome).toBeNull();
    expect((await t.agent.finishSaving(c.id)).join()).toMatch(/evening/i);
    expect(await t.agent.finishSaving(c.id)).toEqual([]);
    expect(c.writes()).toEqual(['reattempt']);
    expect(await t.events(ndr)).toEqual(['DELIVERY_FAILED', 'TMS_WRITE_DELAYED', 'REATTEMPT_SCHEDULED']);
  });

  test('Sunday is never booked: the next day is offered and confirmed', async () => {
    const friday = await makeApp({ now: '2026-12-25T05:00:00Z' }), ndr = makeNdr('FUTURE_DELIVERY_REQUESTED'), c = await friday.chat(ndr);
    expect(await c.say('sunday morning')).toMatch(/sunday/i);
    expect(c.writes()).toEqual([]);
    await c.say('yes');
    expect(friday.tms.shipment(ndr.awb).next_attempt).toEqual({ date: '2026-12-28', slot: 'morning' });
    await friday.db.close();
  });

  test('changing your mind before confirming books only the last choice', async () => {
    const ndr = makeNdr('CUSTOMER_NOT_REACHABLE'), c = await t.chat(ndr);
    await c.say('kal subah'); await c.say('nahi, parso shaam'); await c.say('haan');
    expect(t.tms.shipment(ndr.awb).next_attempt).toEqual({ date: '2026-12-24', slot: 'evening' });
  });
});

describe('address', () => {
  test('pieces are collected one at a time, the pincode is checked, then a slot is booked', async () => {
    const ndr = makeNdr('ADDRESS_ISSUE'), c = await t.chat(ndr);
    await c.say('address galat hai');
    await c.say('B-17, Green Park Extension');
    await c.say('near SBI ATM');
    expect(await c.say('11001')).toMatch(/11001/);
    await c.say('110016');
    expect(c.writes()).toEqual([]);
    await c.say('haan');
    expect(t.tms.shipment(ndr.awb).address).toMatchObject({ line1: 'B-17, Green Park Extension', landmark: 'SBI ATM', pincode: '110016' });
    await c.say('kal shaam'); await c.say('haan');
    expect(c.writes()).toEqual(['address', 'reattempt']);
  });

  test('an unserved pincode is never written', async () => {
    const c = await t.chat(makeNdr('ADDRESS_ISSUE'));
    expect(await c.say('It is Flat 9, Lake View, near City Mall, pincode 999999')).toMatch(/999999/);
    expect(c.writes()).toEqual([]);
  });
});

describe('STOP', () => {
  test('one confirmation, then silence in every direction', async () => {
    const ndr = makeNdr('CUSTOMER_NOT_REACHABLE'), c = await t.chat(ndr);
    expect(await c.say('STOP')).not.toBe('');
    expect(await c.say('why did you message me')).toBe('');
    expect(await t.agent.remind(c.id)).toEqual([]);
    await t.agent.takeOver(c.id);
    expect(await t.agent.sendAsHuman(c.id, 'hello')).toBe('opted_out');
    expect(t.tms.shipment(ndr.awb).opted_out).toBe(true);
  });

  test('works while the TMS is down, and during a human takeover', async () => {
    const ndr = makeNdr('CUSTOMER_NOT_REACHABLE'), c = await t.chat(ndr);
    await t.agent.takeOver(c.id);
    t.tms.faults = Array(6).fill('http500');
    expect(await c.say('stop messaging me')).not.toBe('');
    expect(await c.say('hello')).toBe('');
    await (await t.tenants.find((await t.conversation(c.id)).tenant_id)).writeBack.resumePending();
    expect(t.tms.shipment(ndr.awb).opted_out).toBe(true);
  });

  test('covers later failures on the same phone number', async () => {
    const first = makeNdr('CUSTOMER_NOT_REACHABLE', { phone: '9111111111' }), second = makeNdr('ADDRESS_ISSUE', { phone: '9111111111' });
    t.tms.add(first); t.tms.add(second);
    const tenant = t.tenants.ids()[0]!, open = { opted_out: false };
    const { id } = await t.agent.start(tenant, first, open, 'phone:9111111111');
    await t.agent.receive(id, 'STOP');
    expect((await t.agent.start(tenant, second, open, 'phone:9111111111')).messages).toEqual([]);
    expect(await t.events(second)).toEqual(['DELIVERY_FAILED', 'NOT_CONTACTED']);
  });

  test('a customer the TMS already marked as opted out is never contacted', async () => {
    const ndr = makeNdr('CUSTOMER_NOT_REACHABLE');
    expect((await t.agent.start(t.tenants.ids()[0]!, ndr, { opted_out: true }, `awb:${ndr.awb}`)).messages).toEqual([]);
  });
});

describe('reminder and takeover', () => {
  test('one reminder only, even if asked twice at once', async () => {
    const c = await t.chat(makeNdr('CUSTOMER_NOT_REACHABLE'));
    const sent = await Promise.all([t.agent.remind(c.id), t.agent.remind(c.id)]);
    expect(sent.flat()).toHaveLength(1);
  });

  test('the agent is silent during a takeover and continues after it', async () => {
    const c = await t.chat(makeNdr('CUSTOMER_NOT_REACHABLE'));
    await t.agent.takeOver(c.id);
    expect(await c.say('tomorrow evening')).toBe('');
    expect(await t.agent.sendAsHuman(c.id, 'Hi, this is the desk')).toBe('sent');
    await t.agent.handBack(c.id);
    expect(await c.say('tomorrow evening')).toMatch(/evening/i);
    expect(c.writes()).toEqual([]);
  });

  test('a message delivered twice by the channel is answered once', async () => {
    const c = await t.chat(makeNdr('CUSTOMER_NOT_REACHABLE'));
    expect(await t.agent.receive(c.id, 'tomorrow evening', 'wa-1')).toHaveLength(1);
    expect(await t.agent.receive(c.id, 'tomorrow evening', 'wa-1')).toEqual([]);
  });
});

describe('test hooks and privacy', () => {
  const start = (awb: string, key = 'key') => t.app.inject({ method: 'POST', url: '/api/eval/conversations', payload: { awb, tms_api_key: key } });

  test('bad requests get clear errors', async () => {
    expect((await start('NOPE')).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'POST', url: '/api/eval/conversations', payload: {} })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'POST', url: '/api/eval/conversations/x/messages', payload: { text: 'hi' } })).statusCode).toBe(404);
  });

  test('starting twice returns the same conversation and sends nothing new', async () => {
    const ndr = makeNdr('CUSTOMER_NOT_REACHABLE'), c = await t.chat(ndr);
    expect((await start(ndr.awb)).json()).toEqual({ conversation_id: c.id, messages: [{ text: c.opening }] });
  });

  test('logs and events never contain the message, address, phone or key', async () => {
    const ndr = makeNdr('ADDRESS_ISSUE', { phone: '9812345678' }), c = await t.chat(ndr);
    await c.say('Flat 77, Secret Heights, near Hidden Temple, 560038, call 9812345678'); await c.say('yes');
    const written = JSON.stringify([t.logs, (await t.db.query('SELECT * FROM events')).rows]);
    for (const secret of ['Secret Heights', '9812345678', 'Hidden Temple', '"key"', c.id]) expect(written).not.toContain(secret);
  });

  test('the AI only ever receives masked text, and never an address reply', async () => {
    const seen: string[] = [];
    const ai: Interpreter = { interpret: async (message, question) => { seen.push(message, question); return null; } };
    const a = await makeApp({ ai });
    const c = await a.chat(makeNdr('CUSTOMER_NOT_REACHABLE'));
    await c.say('Asha Verma here, my number is 98123 45678, mail a@b.com, what is happening');
    expect(seen).toHaveLength(2);
    for (const secret of ['Asha', '98123', 'a@b.com']) expect(seen.join()).not.toContain(secret);
    const d = await a.chat(makeNdr('ADDRESS_ISSUE'));
    await d.say('hmm it is somewhere near the big temple gate behind');
    expect(seen).toHaveLength(2);
    await a.db.close();
  });
});

test('the AI is asked for a time the rules missed, and not when they read everything', async () => {
  const seen: string[] = [];
  const ai: Interpreter = { interpret: async (message) => {
    seen.push(message);
    return { meaning: { date: '2026-12-23', slot: 'afternoon', wantsDelivery: true }, costInr: 0.01 };
  } };
  const t = await makeApp({ ai });
  const c = await t.chat(makeNdr('CUSTOMER_NOT_REACHABLE'));
  expect(await c.say('Tomorrow once the kids are at school')).toMatch(/Wednesday, 23 Dec, afternoon/);
  expect(seen).toEqual(['Tomorrow once the kids are at school']);
  await c.say('Tomorrow evening please');
  expect(seen).toHaveLength(1);
  await t.db.close();
});

/** Plays customers against a running server through the test hooks, then checks the real TMS sandbox. */
import assert from 'node:assert/strict';
import { TmsClient } from '../src/tms/client.ts';
import type { Shipment } from '../src/tms/types.ts';

const { TMS_BASE_URL: baseUrl, TMS_API_KEY: apiKey, APP_URL = `http://localhost:${process.env.PORT ?? 3000}` } = process.env;
if (!baseUrl || !apiKey) throw new Error('Set TMS_BASE_URL and TMS_API_KEY in .env');
const client = new TmsClient({ baseUrl, apiKey });

const post = async <T>(url: string, body: unknown): Promise<T> => {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${response.status} from ${new URL(url).pathname}`);
  return response.json() as Promise<T>;
};
const createNdr = async (reason_code: string, language: string) => {
  for (let i = 0; ; i++) {
    try { return await post<{ awb: string }>(`${baseUrl}/v1/sandbox/ndr`, { reason_code, language, customer_name: 'Test User' }); }
    catch (error) { if (i === 8) throw error; await new Promise((r) => setTimeout(r, 4_000)); }
  }
};

type Case = [name: string, reason: string, language: string, turns: string[], check: (s: Shipment) => void];
const booked = (s: Shipment) => {
  assert.equal(s.status, 'REATTEMPT_SCHEDULED');
  assert.equal(s.timeline.filter((e) => e.event === 'REATTEMPT_SCHEDULED').length, 1);
};
const cases: Case[] = [
  ['Hinglish slot', 'CUSTOMER_NOT_REACHABLE', 'hi', ['kal shaam ko bhej do', 'haan sahi hai'], booked],
  ['English address, wrong pincode first', 'ADDRESS_ISSUE', 'en',
    ['Address is wrong. B-17, Green Park Extension, near SBI ATM, pincode 11001', '110016', 'yes', 'tomorrow morning', 'yes'],
    (s) => { booked(s); assert.equal(s.address.pincode, '110016'); assert.equal(s.address.line1, 'B-17, Green Park Extension'); }],
  ['Hindi prepaid', 'COD_NOT_READY', 'hi', ['नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?', 'हाँ, सही है'], (s) => assert.match(s.payment_mode, /^PREPAID/)],
  ['Tamil return', 'CUSTOMER_REFUSED', 'ta', ['வேண்டாம், திருப்பி அனுப்புங்கள்', 'ஆமாம், சரி'], (s) => assert.equal(s.status, 'RTO_CONFIRMED')],
  ['STOP', 'CUSTOMER_NOT_REACHABLE', 'en', ['STOP', 'hello?'], (s) => assert.equal(s.opted_out, true)],
];

let failed = 0;
await Promise.all(cases.map(async ([name, reason, language, turns, check]) => {
  const lines: string[] = [];
  try {
    const { awb } = await createNdr(reason, language);
    const start = await post<{ conversation_id: string; messages: { text: string }[] }>(`${APP_URL}/api/eval/conversations`, { awb, tms_api_key: apiKey });
    const show = (messages: { text: string }[]) => messages.forEach((m) => lines.push(`  agent    | ${m.text.replaceAll('\n', '\n           | ')}`));
    show(start.messages);
    for (const text of turns) {
      lines.push(`  customer | ${text}`);
      show((await post<{ messages: { text: string }[] }>(`${APP_URL}/api/eval/conversations/${start.conversation_id}/messages`, { text })).messages);
    }
    check(await client.getShipment(awb));
    console.log(`PASS ${name}\n${lines.join('\n')}`);
  } catch (error) { failed++; console.log(`FAIL ${name}: ${(error as Error).message}\n${lines.join('\n')}`); }
}));
process.exit(failed ? 1 : 0);

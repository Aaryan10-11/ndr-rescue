import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Agent } from '../src/agent/agent.ts';
import type { Interpreter } from '../src/ai/claude.ts';
import { migrate } from '../src/db/db.ts';
import { Jobs, type JobOptions } from '../src/jobs.ts';
import { createApp } from '../src/server/app.ts';
import { createAuth } from '../src/server/auth.ts';
import { consoleRoutes } from '../src/server/console-routes.ts';
import { evalRoutes } from '../src/server/eval-routes.ts';
import { chatRoutes, webhookRoute } from '../src/server/public-routes.ts';
import { Tenants } from '../src/tenants.ts';
import type { Clock } from '../src/tms/clock.ts';
import type { NdrEvent, ReasonCode } from '../src/tms/types.ts';

/** Sleeping moves time forward instantly, after letting work that is already due run first. */
export class FakeClock implements Clock {
  constructor(public time = 1_000_000) {}
  now() { return this.time; }
  async sleep(ms: number) {
    await new Promise((resolve) => setImmediate(resolve));
    this.time += ms;
  }
}

type Fault = 'http500' | 'lose-response' | 'http429' | 'garbled';

/** In-memory TMS copying the behaviour in docs/tms-findings.md, with faults on demand. */
export class FakeTms {
  faults: Fault[] = [];
  /** Loses the response to every nth write that succeeded, like the test TMS. */
  loseEveryNthWrite = 0;
  private writes = 0;
  requests: { method: string; path: string; key: string | null }[] = [];
  timeline: { awb: string; event: string }[] = [];
  private seen = new Map<string, unknown>();
  private shipments = new Map<string, any>();
  private ndrs = new Map<string, NdrEvent>();
  constructor(private readonly ndrCount = 0) {}

  /** Adds a failed delivery that can be looked up by AWB. */
  add(ndr: NdrEvent) {
    this.ndrs.set(ndr.awb, ndr);
    this.shipments.set(ndr.awb, { awb: ndr.awb, status: 'NDR', payment_mode: 'COD', next_attempt: null, opted_out: false, address: ndr.address });
  }
  shipment(awb: string) { return this.shipments.get(awb); }

  fetch = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const key = new Headers(init.headers).get('idempotency-key');
    this.requests.push({ method: init.method!, path: url.pathname + url.search, key });
    const fault = this.faults.shift();
    if (fault === 'http500') return reply(500, { error: { code: 'INTERNAL', message: 'Upstream timeout' } });
    if (fault === 'http429') return reply(429, { error: { code: 'RATE_LIMITED' } }, { 'retry-after': '34' });
    const response = this.handle(init.method!, url, key, init.body ? JSON.parse(String(init.body)) : undefined);
    const dropped = init.method === 'POST' && this.loseEveryNthWrite > 0 && ++this.writes % this.loseEveryNthWrite === 0;
    if (fault === 'lose-response' || dropped) throw new TypeError('socket closed');
    if (fault === 'garbled') return new Response('{"awb":', { status: 200 });
    return response;
  }) as unknown as typeof fetch;

  private handle(method: string, url: URL, key: string | null, body: any): Response {
    if (url.pathname === '/v1/ndr' && url.searchParams.has('awb')) {
      const ndr = this.ndrs.get(url.searchParams.get('awb')!);
      return reply(200, { data: ndr ? [ndr] : [], next_page: null });
    }
    if (url.pathname.startsWith('/v1/pincodes/')) {
      const pincode = url.pathname.split('/')[3]!;
      return reply(200, { pincode, valid: /^[1-9]\d{5}$/.test(pincode), serviceable: pincode !== '999999' });
    }
    if (url.pathname === '/v1/ndr' && this.ndrs.size) return reply(200, { data: [...this.ndrs.values()], next_page: null });
    if (url.pathname === '/v1/ndr') {
      const page = Number(url.searchParams.get('page')), last = Math.ceil(this.ndrCount / 50);
      const size = Math.min(50, this.ndrCount - (page - 1) * 50);
      return reply(200, {
        data: Array.from({ length: size }, (_, i) => ({ ndr_id: `N${(page - 1) * 50 + i}` })),
        next_page: page < last ? page + 1 : null,
      });
    }
    const [, , , awb, action] = url.pathname.split('/') as [string, string, string, string, string];
    if (method !== 'POST' && this.shipments.has(awb)) return reply(200, this.shipments.get(awb));
    if (method !== 'POST') return reply(404, { error: { code: 'NOT_FOUND', message: 'No such shipment' } });
    if (key && this.seen.has(key)) return reply(200, this.seen.get(key));
    if (body.date && new Date(body.date).getUTCDay() === 0) return reply(422, { error: { code: 'SUNDAY', message: 'No' } });
    if (body.pincode === '999999') return reply(422, { error: { code: 'NOT_SERVICEABLE', message: 'No' } });

    const s = this.shipments.get(awb) ??
      { awb, status: 'NDR', payment_mode: 'COD', next_attempt: null, opted_out: false, address: { pincode: '400013' } };
    if (action === 'reattempt') Object.assign(s, { status: 'REATTEMPT_SCHEDULED', next_attempt: { date: body.date, slot: body.slot } });
    if (action === 'rto') Object.assign(s, { status: 'RTO_CONFIRMED', next_attempt: null });
    if (action === 'address') s.address = body;
    if (action === 'payment-mode') s.payment_mode = 'PREPAID_PENDING';
    if (action === 'opt-out') s.opted_out = true;
    this.shipments.set(awb, s);
    this.timeline.push({ awb, event: action });
    if (key) this.seen.set(key, structuredClone(s));
    return reply(200, s);
  }
}

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers });
}

/** An empty, migrated database of its own for one test file. */
export const freshDb = async () => {
  if (process.env.TEST_DB) return new PGlite({ loadDataDir: new Blob([await readFile(process.env.TEST_DB)]) });
  const db = new PGlite(); // Outside the test run, as in `npm run eval`.
  await migrate(db);
  return db;
};

/** The whole agent on an in-memory database and a fake TMS. */
export async function makeApp(options: { now?: string; ai?: Interpreter; config?: Partial<JobOptions['config']> } = {}) {
  const db = await freshDb(), clock = new FakeClock(Date.parse(options.now ?? '2026-12-22T05:00:00Z')), tms = new FakeTms();
  const tenants = new Tenants(db, { baseUrl: 'http://tms.test', fetch: tms.fetch, clock }, 'test-secret');
  tenants.connect('key');
  const agent = new Agent({ db, clock, tmsFor: tenants.find, ai: options.ai });
  const logs: Record<string, unknown>[] = [];
  const app = createApp((entry) => logs.push(entry));
  evalRoutes(app, agent, tenants);
  chatRoutes(app, db, agent);
  const auth = createAuth('desk-password', 'test-secret');
  auth.routes(app);
  consoleRoutes(app, { db, agent, requireLogin: auth.requireLogin, whatsappInrPerMessage: 0.115 });
  const jobs = new Jobs({ db, clock, agent, tenants, pilotId: Tenants.idFor('key'),
    config: { optOutBy: 'phone', outreachMaxAgeHours: 48, outreachPerHour: 300, reminderMinutes: 120, deskMinutes: 120, ...options.config } });
  webhookRoute(app, 'hook-token', (awb) => jobs.onWebhook(awb), (entry) => logs.push(entry));

  /** Starts a chat through the test hook and returns a function that says one thing. */
  const chat = async (ndr: NdrEvent) => {
    tms.add(ndr);
    const started = await app.inject({ method: 'POST', url: '/api/eval/conversations', payload: { awb: ndr.awb, tms_api_key: 'key' } });
    const { conversation_id: id, messages } = started.json();
    const say = async (text: string): Promise<string> => {
      const response = await app.inject({ method: 'POST', url: `/api/eval/conversations/${id}/messages`, payload: { text } });
      if (response.statusCode !== 200) throw new Error(`HTTP ${response.statusCode}`);
      return response.json().messages.map((m: { text: string }) => m.text).join('\n');
    };
    return { id: id as string, opening: messages[0]?.text as string, say, writes: () => tms.timeline.filter((t) => t.awb === ndr.awb).map((t) => t.event) };
  };
  const conversation = async (id: string) => (await db.query<any>('SELECT * FROM conversations WHERE id = $1', [id])).rows[0];
  const events = async (ndr: NdrEvent) => (await db.query<{ type: string }>('SELECT type FROM events WHERE ndr_id = $1 ORDER BY id', [ndr.ndr_id])).rows.map((r) => r.type);
  return { jobs, db, clock, tms, tenants, agent, app, logs, chat, conversation, events };
}

let count = 0;
export function makeNdr(reason: ReasonCode, over: { language?: string | null; city?: string; brand?: string; phone?: string; awb?: string } = {}): NdrEvent {
  const n = ++count;
  return {
    ndr_id: `NDR${n}`, awb: over.awb ?? `AWB${n}`, brand: over.brand ?? 'Plum', reason_code: reason, courier_remark: '', attempt_no: 1,
    attempted_at: '2026-12-22T05:00:00.000Z', payment_mode: 'COD', cod_amount: 899,
    customer: { name: 'Asha Verma', phone: over.phone ?? `90000${String(n).padStart(5, '0')}`, preferred_language: over.language === undefined ? 'en' : over.language },
    address: { line1: 'Flat 1, Old Lane', city: over.city ?? 'Mumbai', pincode: '400013' },
    items: [{ sku: 'S1', name: 'Face Wash', qty: 1 }],
  };
}

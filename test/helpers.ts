import type { Clock } from '../src/tms/clock.ts';

/** Sleeping moves time forward instantly, after letting work that is already due run first. */
export class FakeClock implements Clock {
  time = 1_000_000;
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
  requests: { method: string; path: string; key: string | null }[] = [];
  timeline: { awb: string; event: string }[] = [];
  private seen = new Map<string, unknown>();
  private shipments = new Map<string, any>();
  constructor(private readonly ndrCount = 0) {}

  fetch = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const key = new Headers(init.headers).get('idempotency-key');
    this.requests.push({ method: init.method!, path: url.pathname + url.search, key });
    const fault = this.faults.shift();
    if (fault === 'http500') return reply(500, { error: { code: 'INTERNAL', message: 'Upstream timeout' } });
    if (fault === 'http429') return reply(429, { error: { code: 'RATE_LIMITED' } }, { 'retry-after': '34' });
    const response = this.handle(init.method!, url, key, init.body ? JSON.parse(String(init.body)) : undefined);
    if (fault === 'lose-response') throw new TypeError('socket closed');
    if (fault === 'garbled') return new Response('{"awb":', { status: 200 });
    return response;
  }) as unknown as typeof fetch;

  private handle(method: string, url: URL, key: string | null, body: any): Response {
    if (url.pathname === '/v1/ndr') {
      const page = Number(url.searchParams.get('page')), last = Math.ceil(this.ndrCount / 50);
      const size = Math.min(50, this.ndrCount - (page - 1) * 50);
      return reply(200, {
        data: Array.from({ length: size }, (_, i) => ({ ndr_id: `N${(page - 1) * 50 + i}` })),
        next_page: page < last ? page + 1 : null,
      });
    }
    const [, , , awb, action] = url.pathname.split('/') as [string, string, string, string, string];
    if (method !== 'POST') return reply(404, { error: { code: 'NOT_FOUND', message: 'No such shipment' } });
    if (key && this.seen.has(key)) return reply(200, this.seen.get(key));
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

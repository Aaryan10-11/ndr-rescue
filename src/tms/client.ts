import { realClock, type Clock } from './clock.ts';
import { TmsRejected, TmsUnavailable } from './errors.ts';
import { RateLimiter, type Priority } from './rate-limiter.ts';
import type { NdrEvent, NdrPage, Pincode, ReasonCode, Shipment, ShipmentState, WriteCommand } from './types.ts';

export interface TmsClientOptions {
  baseUrl: string;
  apiKey: string;
  /** Share one limiter between all clients that use the same key. */
  limiter?: RateLimiter;
  fetch?: typeof fetch;
  clock?: Clock;
  maxAttempts?: number;
  timeoutMs?: number;
  random?: () => number;
  /** Receives method, route and status only. Never bodies, keys or AWBs. */
  log?: (entry: { method: string; route: string; attempt: number; result: string; ms: number }) => void;
}

interface RequestOptions { route: string; body?: unknown; idempotencyKey?: string; priority?: Priority }

export class TmsClient {
  private readonly o: Required<Omit<TmsClientOptions, 'log'>> & Pick<TmsClientOptions, 'log'>;

  constructor(options: TmsClientOptions) {
    const clock = options.clock ?? realClock;
    this.o = {
      ...options,
      baseUrl: options.baseUrl.replace(/\/$/, ''),
      clock,
      limiter: options.limiter ?? new RateLimiter({ clock }),
      fetch: options.fetch ?? fetch,
      maxAttempts: options.maxAttempts ?? 6,
      timeoutMs: options.timeoutMs ?? 10_000,
      random: options.random ?? Math.random,
    };
  }

  /**
   * Reads every page: the first to learn how many there are, then from the last one back to the first. The TMS
   * adds new failures at the end, so they come early. Going back also misses nothing when a failure closes and
   * the rest move up a place. Events can repeat, so callers must upsert.
   */
  async *listNdrs(status: 'open' | 'closed' = 'open'): AsyncGenerator<NdrEvent[]> {
    const read = (page: number) => this.request<NdrPage>('GET', `/v1/ndr?status=${status}&page=${page}&per_page=50`,
      { route: '/v1/ndr', priority: 'background' });
    const first = await read(1);
    yield first.data;
    const last = Math.ceil(first.total / first.per_page);
    if (last > 1) for (let page = last; page >= 1; page--) yield (await read(page)).data;
  }

  async getNdr(awb: string): Promise<NdrEvent | null> {
    const result = await this.request<NdrPage>('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`, { route: '/v1/ndr?awb' });
    return result.data[0] ?? null;
  }

  getShipment(awb: string, priority: Priority = 'live'): Promise<Shipment> {
    return this.request('GET', `/v1/shipments/${encodeURIComponent(awb)}`, { route: '/v1/shipments/:awb', priority });
  }

  getPincode(pincode: string): Promise<Pincode> {
    return this.request('GET', `/v1/pincodes/${encodeURIComponent(pincode)}`, { route: '/v1/pincodes/:pincode' });
  }

  /** Sandbox only: makes a failed delivery to try the agent with. */
  createSandboxNdr(input: { reason_code: ReasonCode; language: string; customer_name: string }): Promise<{ awb: string }> {
    return this.request('POST', '/v1/sandbox/ndr', { route: '/v1/sandbox/ndr', body: input });
  }

  /** The key is required: without it, a retry could book a delivery twice. */
  write(awb: string, command: WriteCommand, idempotencyKey: string): Promise<ShipmentState> {
    return this.request('POST', `/v1/shipments/${encodeURIComponent(awb)}/${command.action}`,
      { route: `/v1/shipments/:awb/${command.action}`, body: command.payload, idempotencyKey });
  }

  private async request<T>(method: 'GET' | 'POST', path: string, options: RequestOptions): Promise<T> {
    const { clock, limiter, maxAttempts } = this.o;
    let problem = '';
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      await limiter.acquire(options.priority ?? 'live');
      const startedAt = clock.now();
      const log = (result: string) =>
        this.o.log?.({ method, route: options.route, attempt, result, ms: clock.now() - startedAt });

      let status: number, body: string, retryAfter: string | null;
      try {
        const response = await this.o.fetch(this.o.baseUrl + path, {
          method,
          headers: {
            authorization: `Bearer ${this.o.apiKey}`,
            ...(options.body !== undefined && { 'content-type': 'application/json' }),
            ...(options.idempotencyKey && { 'idempotency-key': options.idempotencyKey }),
          },
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
          signal: AbortSignal.timeout(this.o.timeoutMs),
        });
        status = response.status;
        retryAfter = response.headers.get('retry-after');
        body = await response.text(); // The connection can also drop here.
      } catch (error) {
        problem = error instanceof Error ? error.name : 'network error';
        log(problem);
        if (attempt < maxAttempts) await this.backoff(attempt);
        continue;
      }

      log(String(status));
      const json = parseJson(body);
      if (status >= 200 && status < 300 && json !== undefined) return json as T;

      if (status === 429) {
        const seconds = Number(retryAfter);
        limiter.pauseFor((Number.isFinite(seconds) && seconds > 0 ? seconds : 5) * 1000);
        problem = 'HTTP 429';
      } else if (status >= 400 && status < 500) {
        const error = (json as { error?: { code?: string; message?: string } } | undefined)?.error;
        throw new TmsRejected(status, error?.code ?? 'UNKNOWN', error?.message ?? 'No details');
      } else {
        problem = json === undefined ? `HTTP ${status} with an unreadable body` : `HTTP ${status}`;
        if (attempt < maxAttempts) await this.backoff(attempt);
      }
    }
    throw new TmsUnavailable(maxAttempts, problem);
  }

  /** 0.5s, 1s, 2s... up to 8s, randomised so clients do not all retry together. */
  private backoff(attempt: number): Promise<void> {
    const ceiling = Math.min(500 * 2 ** (attempt - 1), 8_000);
    return this.o.clock.sleep(ceiling / 2 + this.o.random() * (ceiling / 2));
  }
}

function parseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}

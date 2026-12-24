import type { Agent } from './agent/agent.ts';
import { indiaHour } from './agent/dates.ts';
import type { Config } from './config.ts';
import type { Db } from './db/db.ts';
import type { Log } from './server/app.ts';
import type { Tenants } from './tenants.ts';
import type { Clock } from './tms/clock.ts';
import { TmsRejected } from './tms/errors.ts';
import type { NdrEvent } from './tms/types.ts';

export interface JobOptions {
  db: Db; clock: Clock; agent: Agent; tenants: Tenants; pilotId: string;
  config: Pick<Config, 'optOutBy' | 'outreachMaxAgeHours' | 'outreachPerHour' | 'reminderMinutes' | 'deskMinutes'>;
}

/** Work that no customer message starts: finding failures, first messages, reminders and finishing writes. */
export class Jobs {
  private reaching: Promise<number> | null = null;
  constructor(private readonly o: JobOptions) {}

  /** Every job once, for hosts without timers. One failing job does not stop the others. */
  async runAll(log: Log): Promise<void> {
    const run = (name: string, job: () => Promise<unknown>) => job().catch((error) => logFailure(name, error, log));
    // Vercel stops a run after 300 seconds. Reading the feed may not use up the time for first messages.
    const now = this.o.clock.now();
    await Promise.all([
      run('finish-writes', () => this.finishWrites()),
      run('follow-up', () => this.followUp()),
      run('poll', () => this.poll(now + 150_000)).then(() => run('outreach', () => this.outreach(now + 240_000))),
    ]);
  }

  /** Reads the whole feed. It is not sorted by time, and the webhook drops events, so nothing is skipped. */
  async poll(stopAt = Infinity): Promise<number> {
    const { client } = await this.o.tenants.find(this.o.pilotId);
    let added = 0;
    for await (const page of client.listNdrs()) {
      for (const ndr of page) if (await this.o.agent.saveNdr(this.o.pilotId, ndr)) added++;
      if (this.o.clock.now() > stopAt) break;
    }
    return added;
  }

  /** Writes to customers we have not contacted, newest failure first. Two calls at once share one run. */
  outreach(stopAt = Infinity): Promise<number> {
    return this.reaching ??= this.reachOut(stopAt).finally(() => { this.reaching = null; });
  }

  private async reachOut(stopAt: number): Promise<number> {
    const { db, config, pilotId } = this.o;
    for (let sent = 0; ; sent++) {
      if (!this.isDaytime() || this.o.clock.now() > stopAt) return sent;
      const recent = await db.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM conversations WHERE tenant_id = $1 AND created_at > $2', [pilotId, this.ago(60)]);
      if (recent.rows[0]!.n >= config.outreachPerHour) return sent;
      const { rows } = await db.query<{ event: NdrEvent }>(
        `SELECT n.event FROM ndrs n LEFT JOIN conversations c USING (tenant_id, ndr_id)
         WHERE n.tenant_id = $1 AND c.id IS NULL AND NOT n.skipped AND n.attempted_at > $2
         ORDER BY n.attempted_at DESC LIMIT 1`, [pilotId, this.ago(config.outreachMaxAgeHours * 60)]);
      if (!rows[0]) return sent;
      await this.contact(rows[0].event);
    }
  }

  /** Checks the shipment first: the customer may have opted out, or the desk may have fixed it already. */
  async contact(ndr: NdrEvent, priority: 'live' | 'background' = 'background'): Promise<string | null> {
    const { agent, pilotId, config } = this.o;
    await agent.saveNdr(pilotId, ndr);
    const { client } = await this.o.tenants.find(pilotId);
    try {
      const shipment = await client.getShipment(ndr.awb, priority);
      if (!shipment.next_attempt && !/^(RTO|DELIVERED)/.test(shipment.status)) {
        const scope = config.optOutBy === 'phone' ? `phone:${ndr.customer.phone}` : `awb:${ndr.awb}`;
        return (await agent.start(pilotId, ndr, shipment, scope)).id;
      }
    } catch (error) {
      if (!(error instanceof TmsRejected)) throw error; // An outage: try again on the next run.
    }
    await this.o.db.query('UPDATE ndrs SET skipped = TRUE WHERE tenant_id = $1 AND ndr_id = $2', [pilotId, ndr.ndr_id]);
    return null;
  }

  /** A webhook only tells us where to look. The facts always come from the TMS itself. */
  async onWebhook(awb: string): Promise<void> {
    const { client } = await this.o.tenants.find(this.o.pilotId);
    const ndr = await client.getNdr(awb);
    if (!ndr || ndr.status === 'closed') return;
    await this.o.agent.saveNdr(this.o.pilotId, ndr);
    await this.outreach(); // Newest first, and still under the hourly cap.
  }

  /** Finishes TMS writes that an outage or a restart interrupted. */
  async finishWrites(): Promise<void> {
    const { rows } = await this.o.db.query<{ id: string; tenant_id: string }>(
      `SELECT id, tenant_id FROM conversations WHERE state->>'status' = 'saving'`);
    await this.o.tenants.restore(); // Keys that another copy of the app received.
    const connected = new Set(this.o.tenants.ids());
    for (const { id, tenant_id } of rows) if (connected.has(tenant_id)) await this.o.agent.finishSaving(id);
    for (const id of connected) await (await this.o.tenants.find(id)).writeBack.resumePending();
  }

  /** One reminder, then a person. */
  async followUp(): Promise<void> {
    const { db, agent, config } = this.o;
    const quiet = `outcome IS NULL AND handled_by = 'agent' AND needs_human IS NULL AND last_message_by <> 'customer'
      AND state->>'status' IN ('open', 'confirming')`;
    const late = await db.query<{ id: string }>(
      `SELECT id FROM conversations WHERE ${quiet} AND reminded_at IS NOT NULL AND last_message_at < $1`, [this.ago(config.deskMinutes)]);
    for (const { id } of late.rows) await agent.giveToDesk(id, 'No reply after one reminder');

    if (!this.isDaytime()) return;
    const due = await db.query<{ id: string }>(
      `SELECT id FROM conversations WHERE ${quiet} AND reminded_at IS NULL AND last_message_at < $1`, [this.ago(config.reminderMinutes)]);
    for (const { id } of due.rows) await agent.remind(id);
  }

  /** We only start messages between 9:00 and 21:00 in India. Replies are sent at any time. */
  private isDaytime(): boolean {
    const hour = indiaHour(this.o.clock.now());
    return hour >= 9 && hour < 21;
  }

  private ago(minutes: number) { return new Date(this.o.clock.now() - minutes * 60_000).toISOString(); }
}

function logFailure(job: string, error: unknown, log: Log) {
  log({ job, error: (error as Error).name, code: (error as { code?: string }).code });
}

/** Runs a job again and again, never twice at once. A failure is logged and the next run still happens. */
export function repeat(name: string, everyMs: number, job: () => Promise<unknown>, log: Log): () => void {
  let timer: NodeJS.Timeout, stopped = false;
  const run = async () => {
    try { await job(); } catch (error) { logFailure(name, error, log); }
    if (!stopped) timer = setTimeout(run, everyMs);
  };
  timer = setTimeout(run, 0);
  return () => { stopped = true; clearTimeout(timer); };
}

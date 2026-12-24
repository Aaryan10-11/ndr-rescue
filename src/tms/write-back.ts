import { createHash } from 'node:crypto';
import type { Db } from '../db/db.ts';
import { TmsRejected, TmsUnavailable } from './errors.ts';
import type { TmsClient } from './client.ts';
import type { ShipmentState, WriteCommand } from './types.ts';

export type WriteResult =
  | { status: 'succeeded'; state: ShipmentState }
  | { status: 'rejected'; code: string }
  /** Saved but not confirmed. `resumePending` will finish it. */
  | { status: 'pending' }
  /** This NDR already has a different final outcome. Send it to the desk. */
  | { status: 'conflict' };

export interface WriteRequest {
  ndrId: string;
  awb: string;
  /** Identifies the customer's confirmation. The same confirmation always gives the same key. */
  decisionId: string;
  command: WriteCommand;
}

interface WriteRow {
  id: string; ndr_id: string; awb: string; action: string; payload: unknown; idempotency_key: string;
  status: 'pending' | 'succeeded' | 'rejected'; response: ShipmentState | null; error: string | null;
}

export class WriteBack {
  constructor(private readonly db: Db, private readonly client: TmsClient, private readonly tenantId: string) {}

  async execute(request: WriteRequest): Promise<WriteResult> {
    const { ndrId, awb, command } = request;
    const key = this.idempotencyKey(request);
    // Save first. ON CONFLICT covers both the same key and a second final outcome.
    await this.db.query(
      `INSERT INTO tms_writes (tenant_id, ndr_id, awb, action, payload, idempotency_key)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6) ON CONFLICT DO NOTHING`,
      [this.tenantId, ndrId, awb, command.action, JSON.stringify(command.payload), key]);

    const { rows } = await this.db.query<WriteRow>('SELECT * FROM tms_writes WHERE idempotency_key = $1', [key]);
    return rows[0] ? this.send(rows[0]) : { status: 'conflict' };
  }

  /** Finishes writes left behind by a crash or a long TMS outage. */
  async resumePending(): Promise<WriteResult[]> {
    const { rows } = await this.db.query<WriteRow>(
      `SELECT * FROM tms_writes WHERE tenant_id = $1 AND status = 'pending' ORDER BY id`, [this.tenantId]);
    const results: WriteResult[] = [];
    for (const row of rows) results.push(await this.send(row));
    return results;
  }

  private async send(row: WriteRow): Promise<WriteResult> {
    if (row.status === 'succeeded') return { status: 'succeeded', state: row.response! };
    if (row.status === 'rejected') return { status: 'rejected', code: row.error! };

    const command = { action: row.action, payload: row.payload } as WriteCommand;
    try {
      const state = await this.client.write(row.awb, command, row.idempotency_key);
      if (!wasApplied(command, state)) {
        // A 200 that does not match our request. Stay pending so nothing else gets booked.
        await this.finish(row.id, 'pending', null, 'RESPONSE_MISMATCH');
        return { status: 'pending' };
      }
      await this.finish(row.id, 'succeeded', state, null);
      return { status: 'succeeded', state };
    } catch (error) {
      if (error instanceof TmsRejected) {
        await this.finish(row.id, 'rejected', null, error.code);
        return { status: 'rejected', code: error.code };
      }
      if (error instanceof TmsUnavailable) {
        await this.finish(row.id, 'pending', null, error.lastProblem);
        return { status: 'pending' };
      }
      throw error;
    }
  }

  private async finish(id: string, status: WriteRow['status'], response: ShipmentState | null, error: string | null) {
    // Never move a row out of a finished state if two sends of the same write overlap.
    await this.db.query(
      `UPDATE tms_writes SET status = $2, response = $3::jsonb, error = $4, updated_at = now()
       WHERE id = $1 AND status = 'pending'`,
      [id, status, response && JSON.stringify(response), error]);
  }

  /** The payload is included because the TMS ignores a changed body sent with an old key. */
  private idempotencyKey({ ndrId, awb, decisionId, command }: WriteRequest): string {
    const payload = Object.entries(command.payload).sort(([a], [b]) => (a < b ? -1 : 1));
    return createHash('sha256')
      .update(JSON.stringify([this.tenantId, ndrId, awb, decisionId, command.action, payload]))
      .digest('hex');
  }
}

/** Checks that the TMS did what we asked, not just that it returned 200. */
function wasApplied(command: WriteCommand, state: ShipmentState): boolean {
  switch (command.action) {
    case 'reattempt':
      return state.next_attempt?.date === command.payload.date && state.next_attempt.slot === command.payload.slot;
    case 'address':
      return state.address.pincode === command.payload.pincode && state.address.line1 === command.payload.line1;
    case 'payment-mode': return state.payment_mode.startsWith('PREPAID');
    case 'rto': return state.status === 'RTO_CONFIRMED';
    case 'opt-out': return state.opted_out;
  }
}

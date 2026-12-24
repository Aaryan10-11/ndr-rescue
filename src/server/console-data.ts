import type { Db } from '../db/db.ts';

export const STATUSES = ['needs_desk', 'with_desk', 'waiting', 'saving', 'rescued', 'returned', 'opted_out', 'closed'] as const;
export type Status = (typeof STATUSES)[number];

const STATUS_SQL = `CASE
  WHEN c.handled_by = 'human' AND (c.outcome IS NULL OR c.needs_human IS NOT NULL) THEN 'with_desk'
  WHEN c.needs_human IS NOT NULL THEN 'needs_desk'
  WHEN c.outcome = 'reattempt' THEN 'rescued'
  WHEN c.outcome = 'rto' THEN 'returned'
  WHEN c.outcome = 'opted_out' THEN 'opted_out'
  WHEN c.state->>'status' IN ('closed', 'saving') THEN c.state->>'status'
  ELSE 'waiting' END`;

export interface Filters { status?: Status; reason?: string; brand?: string; language?: string; search?: string; page?: number }
export interface ListRow {
  id: string; awb: string; brand: string; reason: string; city: string; name: string; language: string; status: Status;
  needs_human: string | null; last_text: string | null; last_by: string; last_at: string;
}
const PAGE_SIZE = 50;

export async function listConversations(db: Db, f: Filters) {
  const where: string[] = [], params: unknown[] = [];
  const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replaceAll('?', `$${params.length}`)); };
  if (f.status) add(`${STATUS_SQL} = ?`, f.status);
  if (f.reason) add('n.reason_code = ?', f.reason);
  if (f.brand) add('n.brand = ?', f.brand);
  if (f.language) add('c.language = ?', f.language);
  if (f.search) add(`(strpos(lower(c.awb), lower(?)) > 0 OR strpos(lower(n.event->'customer'->>'name'), lower(?)) > 0)`, f.search);
  const from = `FROM conversations c JOIN ndrs n USING (tenant_id, ndr_id) ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;

  const total = await db.query<{ n: number }>(`SELECT count(*)::int AS n ${from}`, params);
  const { rows } = await db.query<ListRow>(
    `SELECT c.id, c.awb, n.brand, n.reason_code AS reason, n.city, n.event->'customer'->>'name' AS name, c.language, c.needs_human,
       ${STATUS_SQL} AS status, c.last_message_at AS last_at, c.last_message_by AS last_by,
       (SELECT left(m.text, 120) FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_text
     ${from} ORDER BY c.last_message_at DESC, c.id LIMIT ${PAGE_SIZE} OFFSET ${((f.page ?? 1) - 1) * PAGE_SIZE}`, params);
  return { rows, total: total.rows[0]!.n, page_size: PAGE_SIZE };
}

/** The filter choices, with how many chats are in each status. */
export async function listOptions(db: Db) {
  const [brands, statuses] = await Promise.all([
    db.query<{ brand: string }>('SELECT DISTINCT brand FROM ndrs ORDER BY brand'),
    db.query<{ status: Status; n: number }>(`SELECT ${STATUS_SQL} AS status, count(*)::int AS n FROM conversations c GROUP BY 1`),
  ]);
  return { brands: brands.rows.map((r) => r.brand), counts: Object.fromEntries(statuses.rows.map((r) => [r.status, r.n])) };
}

export async function getConversation(db: Db, id: string) {
  const { rows } = await db.query<any>(
    `SELECT c.id, c.tenant_id, c.ndr_id, c.awb, c.language, c.needs_human, c.handled_by, c.outcome, c.ai_cost_inr, c.state, n.event, ${STATUS_SQL} AS status,
       EXISTS (SELECT 1 FROM opt_outs o WHERE o.tenant_id = c.tenant_id AND o.scope = c.opt_out_scope) AS opted_out
     FROM conversations c JOIN ndrs n USING (tenant_id, ndr_id) WHERE c.id = $1`, [id]);
  const c = rows[0];
  if (!c) return null;
  const messages = await db.query<{ id: string; author: string; text: string; at: string }>(
    'SELECT id::text, author, text, at FROM messages WHERE conversation_id = $1 ORDER BY messages.id', [id]);
  const events = await db.query<{ type: string; detail: string; at: string }>(
    'SELECT type, detail, at FROM events WHERE tenant_id = $1 AND ndr_id = $2 ORDER BY id', [c.tenant_id, c.ndr_id]);

  // One line per thing that happened. Message text stays in the chat.
  const timeline = [
    ...events.rows,
    ...messages.rows.map((m) => ({ type: `${m.author.toUpperCase()}_MESSAGE`, detail: '', at: m.at })),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  const { customer, address, items, cod_amount, reason_code, courier_remark, attempted_at, attempt_no } = c.event;
  return {
    id: c.id, awb: c.awb, ndr_id: c.ndr_id, brand: c.event.brand, status: c.status, language: c.language, needs_human: c.needs_human,
    handled_by: c.handled_by, outcome: c.outcome, opted_out: c.opted_out, ai_cost_inr: c.ai_cost_inr, booked: c.state.booked ?? null,
    customer: { name: customer.name, phone: `••••••${customer.phone.slice(-4)}` },
    address: [address.line1, address.landmark, address.city, address.pincode].filter(Boolean).join(', '),
    item: items[0]?.name ?? '', amount: cod_amount, reason: reason_code, remark: courier_remark, attempted_at, attempt_no,
    messages: messages.rows, timeline,
  };
}

/**
 * Contacted: we sent at least one message. Resolved: a new delivery or a return is saved in the TMS.
 * Rescued: a new delivery is booked. The sandbox never reports whether it was delivered.
 */
export async function getMetrics(db: Db, whatsappInrPerMessage: number) {
  const chats = `FROM conversations c JOIN ndrs n USING (tenant_id, ndr_id)
    WHERE EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.author = 'agent')`;
  const counts = `count(*)::int AS contacted, count(*) FILTER (WHERE c.outcome IN ('reattempt', 'rto'))::int AS resolved,
    count(*) FILTER (WHERE c.outcome = 'reattempt')::int AS rescued, count(*) FILTER (WHERE c.outcome = 'rto')::int AS returned`;
  const [failures, all, byReason] = await Promise.all([
    db.query<{ n: number }>('SELECT count(*)::int AS n FROM ndrs'),
    db.query<any>(`SELECT ${counts}, count(*) FILTER (WHERE c.outcome = 'opted_out')::int AS opted_out,
        count(*) FILTER (WHERE c.needs_human IS NOT NULL OR (c.handled_by = 'human' AND c.outcome IS NULL))::int AS desk,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM c.resolved_at - n.attempted_at)) AS resolve_seconds,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM c.resolved_at - c.created_at)) AS chat_seconds,
        COALESCE(sum(c.ai_cost_inr), 0)::float8 AS ai_inr, 
        COALESCE(sum((SELECT count(*) FROM messages m WHERE m.conversation_id = c.id AND m.author <> 'customer')), 0)::int AS sent ${chats}`),
    db.query<any>(`SELECT n.reason_code AS reason, ${counts} ${chats} GROUP BY 1 ORDER BY 2 DESC`),
  ]);
  const { ai_inr, sent, ...m } = all.rows[0];
  const cost = { ai_inr, whatsapp_inr: sent * whatsappInrPerMessage };
  return {
    failures: failures.rows[0]!.n, ...m, by_reason: byReason.rows, ...cost, whatsapp_rate: whatsappInrPerMessage,
    cost_per_rescue: m.rescued ? (cost.ai_inr + cost.whatsapp_inr) / m.rescued : null,
  };
}

import { randomUUID } from 'node:crypto';
import type { Interpreter } from '../ai/claude.ts';
import { maskPersonalData } from '../ai/mask.ts';
import type { Db } from '../db/db.ts';
import { withLock } from '../db/lock.ts';
import type { TmsClient } from '../tms/client.ts';
import type { Clock } from '../tms/clock.ts';
import { TmsUnavailable } from '../tms/errors.ts';
import type { NdrEvent, Shipment, WriteCommand } from '../tms/types.ts';
import type { WriteBack } from '../tms/write-back.ts';
import { indiaDate } from './dates.ts';
import { decide, markSaved, nextStep, startState, type DecideContext, type State } from './decide.ts';
import { render, type Say } from './replies.ts';
import { isPlainYesNo, understandWithRules, type Meaning } from './understand.ts';
import { startingLanguage, type Language } from './words.ts';

export interface Tms { client: TmsClient; writeBack: WriteBack }
export interface AgentOptions {
  db: Db;
  clock: Clock;
  tmsFor: (tenantId: string) => Promise<Tms>;
  ai?: Interpreter;
}
export interface Conversation {
  id: string; tenant_id: string; ndr_id: string; awb: string; opt_out_scope: string; language: Language; state: State;
  handled_by: 'agent' | 'human'; needs_human: string | null; outcome: 'reattempt' | 'rto' | 'opted_out' | null; event: NdrEvent;
}

const WRITE_EVENT: Record<WriteCommand['action'], string> = {
  reattempt: 'REATTEMPT_SCHEDULED', address: 'ADDRESS_UPDATED', 'payment-mode': 'SWITCHED_TO_PREPAID', rto: 'RTO_CONFIRMED', 'opt-out': 'CUSTOMER_OPTED_OUT',
};

export class Agent {
  private readonly queues = new Map<string, Promise<unknown>>();
  constructor(private readonly o: AgentOptions) {}

  /** Saves a failed delivery. Safe to call again for the same one. Returns true if it is new. */
  async saveNdr(tenantId: string, ndr: NdrEvent): Promise<boolean> {
    const { rows } = await this.o.db.query(
      `INSERT INTO ndrs (tenant_id, ndr_id, awb, brand, reason_code, phone, city, attempted_at, event, first_seen_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10) ON CONFLICT DO NOTHING RETURNING ndr_id`,
      [tenantId, ndr.ndr_id, ndr.awb, ndr.brand, ndr.reason_code, ndr.customer.phone, ndr.address.city, ndr.attempted_at, JSON.stringify(ndr), this.now()]);
    if (rows.length) await this.addEvent(tenantId, ndr.ndr_id, 'DELIVERY_FAILED', ndr.reason_code, ndr.attempted_at);
    return rows.length > 0;
  }

  /** Sends the first message. Starting twice returns the same conversation without a second message. */
  start(tenantId: string, ndr: NdrEvent, shipment: Pick<Shipment, 'opted_out'>, optOutScope: string): Promise<{ id: string; messages: string[] }> {
    return this.inOrder(`${tenantId}:${ndr.ndr_id}`, async () => {
      const { db } = this.o;
      await this.saveNdr(tenantId, ndr);
      const existing = await db.query<{ id: string; text: string }>(
        `SELECT c.id, m.text FROM conversations c LEFT JOIN messages m ON m.conversation_id = c.id AND m.author = 'agent'
         WHERE c.tenant_id = $1 AND c.ndr_id = $2 ORDER BY m.id LIMIT 1`, [tenantId, ndr.ndr_id]);
      if (existing.rows[0]) return { id: existing.rows[0].id, messages: existing.rows[0].text ? [existing.rows[0].text] : [] };

      const id = randomUUID(), now = this.now();
      if (shipment.opted_out) await this.saveOptOut(tenantId, optOutScope);
      const optedOut = await this.isOptedOut(tenantId, optOutScope);
      await db.query(
        `INSERT INTO conversations (id, tenant_id, ndr_id, awb, opt_out_scope, language, state, outcome, created_at, last_message_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $9)`,
        [id, tenantId, ndr.ndr_id, ndr.awb, optOutScope, startingLanguage(ndr.customer.preferred_language, ndr.address.city),
          JSON.stringify(startState(ndr.reason_code)), optedOut ? 'opted_out' : null, now]);
      if (optedOut) {
        await this.addEvent(tenantId, ndr.ndr_id, 'NOT_CONTACTED', 'Customer opted out earlier');
        return { id, messages: [] };
      }
      const conversation = (await this.load(id))!;
      const messages = await this.send(conversation, [{
        say: 'opening', reason: ndr.reason_code, name: ndr.customer.name.split(' ')[0]!, brand: ndr.brand,
        item: ndr.items[0]?.name ?? 'parcel', amount: ndr.cod_amount,
      }]);
      return { id, messages };
    });
  }

  /** Handles one customer message and returns the replies, after any TMS write has finished. */
  receive(id: string, text: string, externalId?: string): Promise<string[]> {
    return this.inOrder(id, async () => {
      const c = await this.load(id);
      if (!c) throw new Error('Conversation not found');
      const saved = await this.o.db.query(
        `INSERT INTO messages (conversation_id, author, text, external_id, at) VALUES ($1, 'customer', $2, $3, $4)
         ON CONFLICT DO NOTHING RETURNING id`, [id, text, externalId ?? null, this.now()]);
      if (!saved.rows.length) return []; // The channel delivered the same message twice.
      await this.touch(id, 'customer');
      if (await this.isOptedOut(c.tenant_id, c.opt_out_scope)) return [];

      const meaning = await this.understand(c, text);
      if (meaning.optOut) return this.optOut(c);
      if (c.handled_by === 'human') return [];

      c.language = meaning.language;
      // A confirmed answer is still being saved: finish that before anything else.
      if (c.state.status === 'saving') {
        const messages = await this.execute(c);
        if ((c.state as State).status === 'saving') return messages;
        if (isPlainYesNo(text, meaning)) return messages;
      }
      const decision = await decide(c.state, meaning, await this.decideContext(c));
      c.state = decision.state;
      if (decision.needsHuman) await this.flag(c, decision.needsHuman);
      if (decision.execute) return this.execute(c);
      await this.save(c);
      return this.send(c, decision.say);
    });
  }

  /** Tries again to save a confirmed answer after a TMS outage, then tells the customer. */
  finishSaving(id: string): Promise<string[]> {
    return this.inOrder(id, async () => {
      const c = await this.load(id);
      return c?.state.status === 'saving' ? this.execute(c, true) : [];
    });
  }

  /** One reminder per conversation. The database makes sure of it. */
  remind(id: string): Promise<string[]> {
    return this.inOrder(id, async () => {
      const claimed = await this.o.db.query(
        `UPDATE conversations SET reminded_at = $2 WHERE id = $1 AND reminded_at IS NULL AND outcome IS NULL
         AND handled_by = 'agent' AND last_message_by <> 'customer' RETURNING id`, [id, this.now()]);
      if (!claimed.rows.length) return [];
      const c = (await this.load(id))!;
      await this.addEvent(c.tenant_id, c.ndr_id, 'REMINDER_SENT');
      return this.send(c, [{ say: 'reminder' }, c.state.question]);
    });
  }

  giveToDesk(id: string, reason: string): Promise<void> {
    return this.inOrder(id, async () => { const c = await this.load(id); if (c && !c.outcome) await this.flag(c, reason); });
  }

  /** The agent stays silent until the conversation is handed back. */
  takeOver(id: string): Promise<void> {
    return this.inOrder(id, async () => {
      const c = await this.load(id);
      if (!c || c.handled_by === 'human') return;
      await this.o.db.query(`UPDATE conversations SET handled_by = 'human' WHERE id = $1`, [id]);
      await this.addEvent(c.tenant_id, c.ndr_id, 'HUMAN_TOOK_OVER');
    });
  }

  handBack(id: string): Promise<void> {
    return this.inOrder(id, async () => {
      const c = await this.load(id);
      if (!c || c.handled_by === 'agent') return;
      await this.o.db.query(`UPDATE conversations SET handled_by = 'agent', needs_human = NULL WHERE id = $1`, [id]);
      await this.addEvent(c.tenant_id, c.ndr_id, 'HANDED_BACK_TO_AGENT');
    });
  }

  sendAsHuman(id: string, text: string): Promise<'sent' | 'opted_out' | 'not_taken_over'> {
    return this.inOrder(id, async () => {
      const c = await this.load(id);
      if (c?.handled_by !== 'human') return 'not_taken_over';
      if (await this.isOptedOut(c.tenant_id, c.opt_out_scope)) return 'opted_out';
      await this.deliver(c, 'human', text);
      return 'sent';
    });
  }

  /** A person on the desk records what they agreed. The one-outcome rule still applies. */
  saveAsHuman(id: string, command: Extract<WriteCommand, { action: 'reattempt' | 'rto' }>): Promise<'saved' | 'saving' | 'busy' | 'conflict' | 'not_taken_over' | { rejected: string }> {
    return this.inOrder(id, async () => {
      const c = await this.load(id);
      if (c?.handled_by !== 'human') return 'not_taken_over';
      if (c.outcome === 'reattempt' || c.outcome === 'rto') return 'conflict';
      if (c.state.status === 'saving') return 'busy';
      const before = c.state.status;
      // Saved before the call, like the agent's own writes, so the sweeper can finish it after a crash.
      c.state.proposal = { number: ++c.state.proposals, commands: [command] };
      c.state.status = 'saving';
      await this.save(c);
      const { writeBack } = await this.o.tmsFor(c.tenant_id);
      const result = await writeBack.execute({ ndrId: c.ndr_id, awb: c.awb, decisionId: `${c.id}:${c.state.proposal.number}`, command });
      if (result.status === 'pending') return 'saving';
      delete c.state.proposal;
      if (result.status === 'succeeded') {
        await this.recordOutcome(c, command);
        return 'saved';
      }
      c.state.status = before;
      await this.save(c);
      return result.status === 'conflict' ? 'conflict' : { rejected: result.code };
    });
  }

  async hasConversation(tenantId: string, ndrId: string): Promise<boolean> {
    return (await this.o.db.query('SELECT 1 FROM conversations WHERE tenant_id = $1 AND ndr_id = $2', [tenantId, ndrId])).rows.length > 0;
  }

  async load(id: string): Promise<Conversation | null> {
    const { rows } = await this.o.db.query<Conversation>(
      'SELECT c.*, n.event FROM conversations c JOIN ndrs n USING (tenant_id, ndr_id) WHERE c.id = $1', [id]);
    return rows[0] ?? null;
  }

  // ---------------------------------------------------------------- understanding

  /** Rules first. The AI is asked only when the rules find nothing, several things at once, or a day without a time. */
  private async understand(c: Conversation, text: string): Promise<Meaning> {
    const today = indiaDate(this.o.clock.now());
    const collecting = c.state.topic === 'address' && c.state.status !== 'done';
    const m = understandWithRules(text, { collecting, expect: c.state.expect, language: c.language, today, brand: c.event.brand });
    // While an address is being collected the text stays on our server.
    if (!this.o.ai || c.handled_by === 'human' || m.optOut || m.address || collecting || isPlainYesNo(text, m)) return m;
    const found = [m.date || m.slot, m.wantsReturn, m.wantsPrepaid, m.abuse, m.offTopic, m.discount, m.human].filter(Boolean).length;
    // "Tomorrow, once the kids are at school": the rules know the day but may have missed the time.
    const timeMissing = Boolean(m.date) && !m.slot && text.trim().split(/\s+/).length > 2;
    if (found === 1 && !timeMissing) return m;

    const { name } = c.event.customer;
    const masked = maskPersonalData(text, { name, line1: c.event.address.line1 });
    // The question is rebuilt in English and never contains the address.
    const question = c.state.question.say === 'confirm' ? 'Please confirm the details.' : render('en', c.state.question);
    const result = await this.o.ai.interpret(masked, question, today);
    if (!result) return m;
    await this.o.db.query('UPDATE conversations SET ai_cost_inr = ai_cost_inr + $2 WHERE id = $1', [c.id, result.costInr]);
    const understood = Object.values(result.meaning).some(Boolean);
    return understood ? { ...m, ...result.meaning, date: result.meaning.date ?? m.date, slot: result.meaning.slot ?? m.slot } : m;
  }

  private async decideContext(c: Conversation): Promise<DecideContext> {
    const { client } = await this.o.tmsFor(c.tenant_id);
    return {
      now: this.o.clock.now(),
      city: c.event.address.city,
      checkPincode: async (pincode) => {
        if (!/^[1-9]\d{5}$/.test(pincode)) return 'invalid';
        try {
          const { valid, serviceable } = await client.getPincode(pincode);
          return !valid ? 'invalid' : serviceable ? 'ok' : 'not_serviceable';
        } catch (error) {
          // The address write checks the pincode again, so an outage here is not a risk.
          if (error instanceof TmsUnavailable) return 'ok';
          return 'invalid';
        }
      },
    };
  }

  // ---------------------------------------------------------------- acting

  private async execute(c: Conversation, retry = false): Promise<string[]> {
    const { writeBack } = await this.o.tmsFor(c.tenant_id);
    const { proposal } = c.state;
    if (!proposal) return [];
    const say: Say[] = [];
    // Saved before the first call: after a crash the same proposal is sent with the same keys.
    const alreadyTold = c.state.status === 'saving';
    c.state.status = 'saving';
    await this.save(c);

    const context = await this.decideContext(c);
    while (proposal.commands.length) {
      const command = proposal.commands[0]!;
      const result = await writeBack.execute({ ndrId: c.ndr_id, awb: c.awb, decisionId: `${c.id}:${proposal.number}`, command });
      if (result.status === 'pending') {
        await this.save(c);
        if (!alreadyTold) await this.addEvent(c.tenant_id, c.ndr_id, 'TMS_WRITE_DELAYED', command.action);
        return this.send(c, alreadyTold && retry ? say : [...say, { say: 'stillSaving' }]);
      }
      if (result.status === 'conflict') {
        await this.flag(c, 'This NDR already has another outcome');
        c.state.status = 'open';
        delete c.state.proposal;
        await this.save(c);
        return this.send(c, [...say, { say: 'changeToDesk' }]);
      }
      if (result.status === 'rejected') {
        await this.addEvent(c.tenant_id, c.ndr_id, 'TMS_REJECTED', `${command.action}: ${result.code}`);
        return this.send(c, [...say, ...await this.recover(c, command, result.code, context)]);
      }
      proposal.commands.shift();
      say.push(await this.recordOutcome(c, command));
    }
    if ((c.state as State).status !== 'done') {
      const next = await nextStep(c.state, context); // The address is fixed; now book the delivery.
      say.push(...next.say);
    }
    await this.save(c);
    return this.send(c, say);
  }

  /** The TMS has accepted a write: add it to the timeline and close the case if it was the final outcome. */
  private async recordOutcome(c: Conversation, command: WriteCommand): Promise<Say> {
    const detail = command.action === 'reattempt' ? `${command.payload.date} ${command.payload.slot}` : '';
    await this.addEvent(c.tenant_id, c.ndr_id, WRITE_EVENT[command.action], detail);
    const say = markSaved(c.state, command);
    if (command.action === 'reattempt' || command.action === 'rto') {
      c.outcome = command.action;
      await this.o.db.query('UPDATE conversations SET outcome = $2, resolved_at = $3, needs_human = NULL WHERE id = $1', [c.id, command.action, this.now()]);
    }
    await this.save(c);
    return say;
  }

  /** The TMS said no. Ask for the part it did not accept, or give it to a person. */
  private async recover(c: Conversation, command: WriteCommand, code: string, context: DecideContext): Promise<Say[]> {
    const { state } = c, { draft } = state;
    if (command.action === 'address' && code === 'NOT_SERVICEABLE') {
      const pincode = command.payload.pincode;
      delete draft.pincode;
      await nextStep(state, context);
      state.question = { say: 'notServiceable', pincode };
    } else if (command.action === 'reattempt') {
      draft.date = draft.slot = undefined;
      await nextStep(state, context);
    } else {
      await this.flag(c, `TMS rejected ${command.action}: ${code}`);
      state.status = 'open';
      delete state.proposal;
      await this.save(c);
      return [{ say: 'handoff' }];
    }
    await this.save(c);
    return [state.question];
  }

  private async optOut(c: Conversation): Promise<string[]> {
    // Block on our side first, so nothing else goes out even if the TMS is down.
    await this.saveOptOut(c.tenant_id, c.opt_out_scope);
    c.state.status = 'closed';
    delete c.state.proposal;
    await this.save(c);
    await this.o.db.query(`UPDATE conversations SET outcome = COALESCE(outcome, 'opted_out'), needs_human = NULL WHERE id = $1`, [c.id]);
    const { writeBack } = await this.o.tmsFor(c.tenant_id);
    await writeBack.execute({ ndrId: c.ndr_id, awb: c.awb, decisionId: `${c.id}:opt-out`, command: { action: 'opt-out', payload: {} } });
    await this.addEvent(c.tenant_id, c.ndr_id, 'CUSTOMER_OPTED_OUT');
    const text = render(c.language, { say: 'optedOut' });
    await this.deliver(c, 'agent', text);
    return [text];
  }

  // ---------------------------------------------------------------- storage and sending

  /** The only way the agent sends normal messages. Silent after STOP and while a person has the chat. */
  private async send(c: Conversation, say: Say[]): Promise<string[]> {
    if (!say.length || c.handled_by === 'human' || await this.isOptedOut(c.tenant_id, c.opt_out_scope)) return [];
    const text = say.map((s) => render(c.language, s)).join('\n');
    await this.deliver(c, 'agent', text);
    return [text];
  }

  private async deliver(c: Conversation, author: 'agent' | 'human', text: string) {
    await this.o.db.query('INSERT INTO messages (conversation_id, author, text, at) VALUES ($1, $2, $3, $4)', [c.id, author, text, this.now()]);
    await this.touch(c.id, author);
  }

  private async touch(id: string, author: string) {
    await this.o.db.query('UPDATE conversations SET last_message_at = $2, last_message_by = $3 WHERE id = $1', [id, this.now(), author]);
  }

  private async save(c: Conversation) {
    await this.o.db.query('UPDATE conversations SET state = $2::jsonb, language = $3 WHERE id = $1', [c.id, JSON.stringify(c.state), c.language]);
  }

  private async flag(c: Conversation, reason: string) {
    await this.o.db.query('UPDATE conversations SET needs_human = $2 WHERE id = $1', [c.id, reason]);
    await this.addEvent(c.tenant_id, c.ndr_id, 'SENT_TO_DESK', reason);
  }

  private async addEvent(tenantId: string, ndrId: string, type: string, detail = '', at = this.now()) {
    await this.o.db.query('INSERT INTO events (tenant_id, ndr_id, type, detail, at) VALUES ($1, $2, $3, $4, $5)', [tenantId, ndrId, type, detail, at]);
  }

  private async saveOptOut(tenantId: string, scope: string) {
    await this.o.db.query('INSERT INTO opt_outs (tenant_id, scope, at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [tenantId, scope, this.now()]);
  }

  private async isOptedOut(tenantId: string, scope: string): Promise<boolean> {
    return (await this.o.db.query('SELECT 1 FROM opt_outs WHERE tenant_id = $1 AND scope = $2', [tenantId, scope])).rows.length > 0;
  }

  private now() { return new Date(this.o.clock.now()).toISOString(); }

  /** Messages in one conversation are handled one at a time, in order here and across copies of the app. */
  private inOrder<T>(key: string, work: () => Promise<T>): Promise<T> {
    const locked = () => withLock(this.o.db, key, work);
    const result = (this.queues.get(key) ?? Promise.resolve()).then(locked, locked);
    const settled = result.catch(() => {}).then(() => { if (this.queues.get(key) === settled) this.queues.delete(key); });
    this.queues.set(key, settled);
    return result;
  }
}

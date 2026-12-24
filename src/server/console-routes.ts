import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Agent } from '../agent/agent.ts';
import { dateProblem, SLOTS } from '../agent/dates.ts';
import type { Db } from '../db/db.ts';
import type { ReasonCode, Slot } from '../tms/types.ts';
import { HttpError } from './app.ts';
import { getConversation, getMetrics, listConversations, listOptions, STATUSES, type Filters } from './console-data.ts';

export const REASONS: ReasonCode[] = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'];

export interface ConsoleOptions {
  db: Db; agent: Agent; requireLogin: (request: FastifyRequest) => Promise<void>; whatsappInrPerTemplate: number;
  /** Creates a failed delivery in the sandbox and starts its chat. Missing outside the sandbox. */
  createTestFailure?: (input: { reason_code: ReasonCode; language: string; customer_name: string }) => Promise<string | null>;
}
type Id = { Params: { id: string } };
const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });

/** Everything the ops desk can do. Every route needs a login. */
export function consoleRoutes(parent: FastifyInstance, o: ConsoleOptions) {
  void parent.register(async (app) => {
    app.addHook('onRequest', o.requireLogin);

    app.get<{ Querystring: Filters }>('/api/console/conversations', {
      schema: { querystring: object({
        status: { type: 'string', enum: STATUSES }, reason: { type: 'string', enum: REASONS }, brand: text(80),
        language: { type: 'string', enum: ['en', 'hinglish', 'hi', 'ta'] }, search: text(80), page: { type: 'integer', minimum: 1, maximum: 10_000 },
      }, []) },
    }, async (request) => ({ ...await listConversations(o.db, request.query), ...await listOptions(o.db) }));

    app.get('/api/console/metrics', async () => ({ ...await getMetrics(o.db, o.whatsappInrPerTemplate), can_create_test: Boolean(o.createTestFailure) }));

    const load = async (id: string) => {
      const c = await getConversation(o.db, id);
      if (!c) throw new HttpError(404, 'Conversation not found');
      return c;
    };
    app.get<Id>('/api/console/conversations/:id', async (request) => load(request.params.id));

    app.post<Id>('/api/console/conversations/:id/takeover', async (request) => {
      await o.agent.takeOver(request.params.id);
      return load(request.params.id);
    });
    app.post<Id>('/api/console/conversations/:id/handback', async (request) => {
      await o.agent.handBack(request.params.id);
      return load(request.params.id);
    });

    app.post<Id & { Body: { text: string } }>('/api/console/conversations/:id/messages', { schema: { body: object({ text: text(2000) }) } }, async (request) => {
      const result = await o.agent.sendAsHuman(request.params.id, request.body.text);
      if (result === 'opted_out') throw new HttpError(409, 'This customer opted out. They cannot be messaged.');
      if (result === 'not_taken_over') throw new HttpError(409, 'Take over the chat first.');
      return load(request.params.id);
    });

    app.post<Id & { Body: { action: 'reattempt' | 'rto'; date?: string; slot?: Slot } }>('/api/console/conversations/:id/outcome', {
      schema: { body: object({ action: { type: 'string', enum: ['reattempt', 'rto'] }, date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, slot: { type: 'string', enum: SLOTS } }, ['action']) },
    }, async (request) => {
      const { action, date, slot } = request.body;
      if (action === 'reattempt') {
        if (!date || !slot) throw new HttpError(400, 'Choose a day and a slot.');
        if (dateProblem(date, slot, Date.now())) throw new HttpError(400, 'Choose a day within 3 days that is not a Sunday, and a slot that has not passed.');
      }
      const result = await o.agent.saveAsHuman(request.params.id, action === 'reattempt'
        ? { action, payload: { date: date!, slot: slot! } } : { action: 'rto', payload: { reason: 'Agreed with the NDR desk' } });
      if (result === 'not_taken_over') throw new HttpError(409, 'Take over the chat first.');
      if (result === 'busy') throw new HttpError(409, 'An earlier answer is still being saved. Try again in a minute.');
      if (result === 'conflict') throw new HttpError(409, 'This delivery already has a final outcome. Change it in the TMS to avoid a double booking.');
      if (typeof result === 'object') throw new HttpError(422, `The TMS did not accept this (${result.rejected}).`);
      return load(request.params.id);
    });

    const { createTestFailure } = o;
    if (createTestFailure) app.post<{ Body: { reason_code: ReasonCode; language: string; customer_name: string } }>('/api/console/test-failures', {
      schema: { body: object({ reason_code: { type: 'string', enum: REASONS }, language: { type: 'string', enum: ['en', 'hi', 'ta'] }, customer_name: text(60) }) },
    }, async (request) => {
      const id = await createTestFailure(request.body);
      if (!id) throw new HttpError(502, 'The TMS did not return the new failure. Try again.');
      return { id };
    });
  });
}

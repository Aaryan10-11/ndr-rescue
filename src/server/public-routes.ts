import type { FastifyInstance } from 'fastify';
import type { Agent } from '../agent/agent.ts';
import type { Db } from '../db/db.ts';
import { HttpError, type Log } from './app.ts';

/** The customer's side of the chat. The unguessable id in the link is the only access they need. */
export function chatRoutes(app: FastifyInstance, db: Db, agent: Agent) {
  const read = async (id: string) => {
    const c = await agent.load(id);
    if (!c) throw new HttpError(404, 'This chat link is not valid');
    const { rows } = await db.query<{ id: string; author: string; text: string; at: string }>(
      'SELECT id::text, author, text, at FROM messages WHERE conversation_id = $1 ORDER BY messages.id', [id]);
    return { brand: c.event.brand, messages: rows.map((m) => ({ ...m, author: m.author === 'customer' ? 'customer' : 'company' })) };
  };
  app.get<{ Params: { id: string } }>('/api/chat/:id', async (request) => read(request.params.id));

  app.post<{ Params: { id: string }; Body: { text: string; client_id: string } }>('/api/chat/:id/messages', {
    schema: { body: { type: 'object', required: ['text', 'client_id'], properties: {
      text: { type: 'string', minLength: 1, maxLength: 2000 }, client_id: { type: 'string', minLength: 1, maxLength: 64 } } } },
  }, async (request) => {
    const { id } = request.params;
    if (!await agent.load(id)) throw new HttpError(404, 'This chat link is not valid');
    // The client id makes a resend after a lost connection harmless.
    await agent.receive(id, request.body.text, request.body.client_id);
    return read(id);
  });
}

/** Keeps a host that stops after the reply awake until the work is done. A normal server needs nothing. */
export type RunLater = (work: Promise<unknown>) => void;

/** The payload format is not documented, so we only look for an AWB and read the rest from the TMS. */
export function findAwb(body: unknown, depth = 0): string | null {
  if (!body || typeof body !== 'object' || depth > 3) return null;
  const { awb } = body as { awb?: unknown };
  if (typeof awb === 'string' && /^[\w-]{4,64}$/.test(awb)) return awb;
  for (const value of Object.values(body)) {
    const found = findAwb(value, depth + 1);
    if (found) return found;
  }
  return null;
}

export function webhookRoute(app: FastifyInstance, token: string, onAwb: (awb: string) => Promise<void>, log: Log, runLater: RunLater = () => {}) {
  app.post<{ Params: { token: string } }>('/api/webhooks/tms/:token', async (request, reply) => {
    if (request.params.token !== token) throw new HttpError(404, 'Not found');
    const awb = findAwb(request.body);
    // Answer at once. If this fails, the next poll finds the same event.
    if (awb) runLater(onAwb(awb).catch((error: Error) => log({ job: 'webhook', error: error.name })));
    return reply.code(202).send({ ok: true });
  });
}

/** Runs the background jobs when a scheduler calls. Answers at once, because schedulers stop waiting after about 30 seconds. */
export function jobsRoute(app: FastifyInstance, token: string, runJobs: () => Promise<void>, runLater: RunLater) {
  app.post('/api/jobs/run', async (request, reply) => {
    if (request.headers.authorization !== `Bearer ${token}`) throw new HttpError(401, 'Wrong token');
    runLater(runJobs());
    return reply.code(202).send({ ok: true });
  });
}

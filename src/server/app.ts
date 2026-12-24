import Fastify, { type FastifyInstance } from 'fastify';

/** An error whose message is safe to show to the caller. */
export class HttpError extends Error {
  constructor(readonly statusCode: number, message: string) { super(message); }
}

export type Log = (entry: Record<string, unknown>) => void;

/** The web server without routes. Logs never contain bodies, ids, messages or keys. */
export function createApp(log: Log): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024 });

  app.addHook('onSend', async (_request, reply) => {
    // The chat link is a secret, so it must not leak to other sites as a referrer.
    reply.headers({ 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' });
  });

  app.addHook('onResponse', async (request, reply) => {
    log({ method: request.method, route: request.routeOptions.url ?? 'unknown', status: reply.statusCode, ms: Math.round(reply.elapsedTime) });
  });

  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, request, reply) => {
    if (error instanceof HttpError) return reply.code(error.statusCode).send({ error: error.message });
    if (error.statusCode && error.statusCode < 500) return reply.code(error.statusCode).send({ error: 'Invalid request' });
    // The error message could quote customer data, so only the code location is logged.
    log({ route: request.routeOptions.url, error: error.name, code: error.code, stack: error.stack?.split('\n').slice(1, 5).map((l) => l.trim()) });
    return reply.code(500).send({ error: 'Something went wrong' });
  });
  return app;
}

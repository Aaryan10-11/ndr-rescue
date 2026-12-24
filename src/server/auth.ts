import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { HttpError } from './app.ts';

const COOKIE = 'ndr_console', HOURS = 12, MAX_FAILURES = 10, FAILURE_WINDOW_MS = 10 * 60_000;

/** One shared password for the pilot desk. The cookie is signed, so nothing is stored on the server. */
export function createAuth(password: string, secret: string, now = Date.now) {
  const sign = (text: string) => createHmac('sha256', `${secret}:${password}`).update(text).digest('base64url');
  const same = (a: string, b: string) => timingSafeEqual(Buffer.from(sign(a)), Buffer.from(sign(b)));
  let failures: number[] = [];

  const isLoggedIn = (request: FastifyRequest): boolean => {
    const value = request.headers.cookie?.match(new RegExp(`(?:^|; )${COOKIE}=([^;]+)`))?.[1];
    const [expires = '', signature = ''] = value?.split('.') ?? [];
    return Number(expires) > now() && same(signature, sign(expires));
  };

  return {
    requireLogin: async (request: FastifyRequest) => { if (!isLoggedIn(request)) throw new HttpError(401, 'Please log in'); },
    routes(app: FastifyInstance) {
      app.post<{ Body: { password: string } }>('/api/login', {
        schema: { body: { type: 'object', required: ['password'], properties: { password: { type: 'string', maxLength: 200 } } } },
      }, async (request, reply) => {
        failures = failures.filter((at) => at > now() - FAILURE_WINDOW_MS);
        if (failures.length >= MAX_FAILURES) throw new HttpError(429, 'Too many wrong passwords. Try again in 10 minutes.');
        if (!same(request.body.password, password)) { failures.push(now()); throw new HttpError(401, 'Wrong password'); }
        const expires = String(now() + HOURS * 3_600_000);
        const secure = request.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
        reply.header('set-cookie', `${COOKIE}=${expires}.${sign(expires)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${HOURS * 3600}${secure}`);
        return { ok: true };
      });
      app.post('/api/logout', async (_request, reply) => {
        reply.header('set-cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
        return { ok: true };
      });
    },
  };
}

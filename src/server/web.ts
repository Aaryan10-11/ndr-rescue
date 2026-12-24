import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

/** Serves the built pages. `npm run build` creates them. */
export async function webPages(app: FastifyInstance) {
  const root = fileURLToPath(new URL('../../dist', import.meta.url));
  if (!existsSync(root)) return;
  await app.register(fastifyStatic, { root });
  app.get('/chat/:id', (_request, reply) => reply.sendFile('index.html'));
}

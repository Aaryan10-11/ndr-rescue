import type { IncomingMessage, ServerResponse } from 'node:http';
import { attachDatabasePool, waitUntil } from '@vercel/functions';
import { readConfig } from './config.ts';
import { jobsRoute } from './server/public-routes.ts';
import { log, start } from './server/start.ts';

/**
 * The app on Vercel. Nothing runs between requests there, so instead of timers an outside scheduler
 * calls POST /api/jobs/run. Vercel serves the web pages itself.
 */
async function startOnVercel() {
  const config = readConfig(process.env);
  if (!config.jobsToken) throw new Error('Set JOBS_TOKEN (see .env.example)');
  const { app, jobs } = await start(config, { onPool: attachDatabasePool, runLater: waitUntil });
  jobsRoute(app, config.jobsToken, () => jobs.runAll(log), waitUntil);
  await app.ready();
  return app;
}

let starting: ReturnType<typeof startOnVercel> | null = null;

export default async function handler(request: IncomingMessage, response: ServerResponse) {
  try {
    const app = await (starting ??= startOnVercel());
    app.server.emit('request', request, response);
  } catch (error) {
    starting = null; // The next request tries again, for example after a database outage.
    log({ startFailed: (error as Error).name, code: (error as { code?: string }).code, reason: /^Set \w+/.exec((error as Error).message)?.[0] });
    response.writeHead(503, { 'content-type': 'application/json' }).end('{"error":"The app could not start"}');
  }
}

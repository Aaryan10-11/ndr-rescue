import { readConfig } from './config.ts';
import { repeat } from './jobs.ts';
import { log, start } from './server/start.ts';
import { webPages } from './server/web.ts';

/** The app as one server that is always on. On Vercel, vercel.ts is used instead. */
const config = readConfig(process.env);
const { app, jobs, close } = await start(config);
await webPages(app);

await app.listen({ port: config.port, host: '0.0.0.0' });
log({ started: true, port: config.port, ai: Boolean(config.anthropicApiKey), evalHooks: config.evalHooks });

const MINUTE = 60_000;
const stops = [
  repeat('poll', config.pollMinutes * MINUTE, () => jobs.poll(), log),
  repeat('outreach', MINUTE, () => jobs.outreach(), log),
  repeat('finish-writes', MINUTE, () => jobs.finishWrites(), log),
  repeat('follow-up', MINUTE, () => jobs.followUp(), log),
];

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    for (const stop of stops) stop();
    await app.close();
    await close();
    process.exit(0);
  });
}

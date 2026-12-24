import { Agent } from './agent/agent.ts';
import { ClaudeInterpreter } from './ai/claude.ts';
import { readConfig } from './config.ts';
import { connect } from './db/connect.ts';
import { migrate } from './db/db.ts';
import { Jobs, repeat } from './jobs.ts';
import { createApp, type Log } from './server/app.ts';
import { createAuth } from './server/auth.ts';
import { consoleRoutes } from './server/console-routes.ts';
import { evalRoutes } from './server/eval-routes.ts';
import { chatRoutes, webhookRoute } from './server/public-routes.ts';
import { webPages } from './server/web.ts';
import { Tenants } from './tenants.ts';
import { realClock } from './tms/clock.ts';

const config = readConfig(process.env);
const log: Log = (entry) => console.log(JSON.stringify({ at: new Date().toISOString(), ...entry }));

const { db, close } = await connect(config.databaseUrl);
await migrate(db);

const tenants = new Tenants(db, { baseUrl: config.tmsBaseUrl, log: (e) => log({ tms: e.route, ...e, route: undefined }) }, config.appSecret);
await tenants.restore();
const pilot = tenants.connect(config.tmsApiKey);

const ai = config.anthropicApiKey ? new ClaudeInterpreter(config.anthropicApiKey, config.usdToInr) : undefined;
const agent = new Agent({ db, clock: realClock, tmsFor: tenants.find, ai });
const jobs = new Jobs({ db, clock: realClock, agent, tenants, pilotId: Tenants.idFor(config.tmsApiKey), config });

const app = createApp(log);
app.get('/healthz', async () => { await db.query('SELECT 1'); return { ok: true, ai: Boolean(ai) }; });
if (config.evalHooks) evalRoutes(app, agent, tenants);
chatRoutes(app, db, agent);
if (config.webhookToken) webhookRoute(app, config.webhookToken, (awb) => jobs.onWebhook(awb), log);

const auth = createAuth(config.consolePassword, config.appSecret ?? '');
auth.routes(app);
consoleRoutes(app, {
  db, agent, requireLogin: auth.requireLogin, whatsappInrPerTemplate: config.whatsappInrPerTemplate,
  createTestFailure: async (input) => {
    const { awb } = await pilot.client.createSandboxNdr(input);
    const ndr = await pilot.client.getNdr(awb);
    return ndr && jobs.contact(ndr, 'live');
  },
});
await webPages(app);

await app.listen({ port: config.port, host: '0.0.0.0' });
log({ started: true, port: config.port, ai: Boolean(ai), evalHooks: config.evalHooks });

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

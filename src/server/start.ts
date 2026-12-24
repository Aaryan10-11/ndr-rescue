import { Agent } from '../agent/agent.ts';
import { ClaudeInterpreter } from '../ai/claude.ts';
import type { Config } from '../config.ts';
import { connect, type ConnectOptions } from '../db/connect.ts';
import { migrate } from '../db/db.ts';
import { Jobs } from '../jobs.ts';
import { Tenants } from '../tenants.ts';
import { realClock } from '../tms/clock.ts';
import { createApp, type Log } from './app.ts';
import { createAuth } from './auth.ts';
import { consoleRoutes } from './console-routes.ts';
import { evalRoutes } from './eval-routes.ts';
import { chatRoutes, webhookRoute } from './public-routes.ts';

export const log: Log = (entry) => console.log(JSON.stringify({ at: new Date().toISOString(), ...entry }));

/** Builds the whole app except what differs by host: who calls the jobs and who serves the web pages. */
export async function start(config: Config, options: ConnectOptions & { runLater?: (work: Promise<unknown>) => void } = {}) {
  const { db, close } = await connect(config.databaseUrl, options);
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
  if (config.webhookToken) webhookRoute(app, config.webhookToken, (awb) => jobs.onWebhook(awb), log, options.runLater);

  const auth = createAuth(config.consolePassword, config.appSecret ?? '');
  auth.routes(app);
  consoleRoutes(app, {
    db, agent, requireLogin: auth.requireLogin, whatsappInrPerMessage: config.whatsappInrPerMessage,
    createTestFailure: async (input) => {
      const { awb } = await pilot.client.createSandboxNdr(input);
      const ndr = await pilot.client.getNdr(awb);
      return ndr && jobs.contact(ndr, 'live');
    },
  });
  return { app, jobs, close };
}

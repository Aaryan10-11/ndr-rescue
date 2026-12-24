import Fastify from 'fastify';
import { expect, test } from 'vitest';
import { Agent } from '../src/agent/agent.ts';
import { withLock } from '../src/db/lock.ts';
import { evalRoutes } from '../src/server/eval-routes.ts';
import { jobsRoute } from '../src/server/public-routes.ts';
import { Tenants } from '../src/tenants.ts';
import { makeApp, makeNdr } from './helpers.ts';

/** Vercel can run several copies of the app at once. They share the database and nothing else. */
async function twoCopies() {
  const first = await makeApp();
  const tenants = new Tenants(first.db, { baseUrl: 'http://tms.test', fetch: first.tms.fetch, clock: first.clock }, 'test-secret');
  const agent = new Agent({ db: first.db, clock: first.clock, tmsFor: tenants.find });
  const app = Fastify();
  evalRoutes(app, agent, tenants);
  const sayToSecond = async (id: string, text: string) =>
    (await app.inject({ method: 'POST', url: `/api/eval/conversations/${id}/messages`, payload: { text } }));
  return { first, sayToSecond };
}

test('a chat started on one copy continues on another that never saw the TMS key', async () => {
  const { first, sayToSecond } = await twoCopies();
  const chat = await first.chat(makeNdr('CUSTOMER_NOT_REACHABLE'));
  await chat.say('tomorrow evening');
  const reply = await sayToSecond(chat.id, 'yes');
  expect(reply.statusCode).toBe(200);
  expect(chat.writes()).toEqual(['reattempt']);
});

test('two copies that get "yes" at the same moment book once', async () => {
  const { first, sayToSecond } = await twoCopies();
  const chat = await first.chat(makeNdr('CUSTOMER_NOT_REACHABLE'));
  await chat.say('tomorrow evening');
  await Promise.all([chat.say('yes'), sayToSecond(chat.id, 'yes')]);
  expect(chat.writes()).toEqual(['reattempt']);
});

test('the lock lets one in at a time, and a copy that died does not hold it forever', async () => {
  const { db } = await makeApp();
  let inside = 0, most = 0;
  await Promise.all([1, 2, 3].map(() => withLock(db, 'chat', async () => {
    most = Math.max(most, ++inside);
    await new Promise((resolve) => setTimeout(resolve, 20));
    inside--;
  })));
  expect(most).toBe(1);

  await db.query(`INSERT INTO locks VALUES ('dead', 'gone', now() - interval '1 second')`);
  expect(await withLock(db, 'dead', async () => 'done')).toBe('done');
  expect((await db.query('SELECT * FROM locks')).rows).toEqual([]);
});

test('the scheduler needs the token, gets an answer at once, and one run does every job', async () => {
  const { jobs, tms, db, app, logs } = await makeApp();
  tms.add(makeNdr('CUSTOMER_NOT_REACHABLE'));
  const later: Promise<unknown>[] = [];
  jobsRoute(app, 'job-token', () => jobs.runAll((e) => logs.push(e)), (work) => later.push(work));
  const call = (authorization?: string) => app.inject({ method: 'POST', url: '/api/jobs/run', headers: { ...(authorization && { authorization }) } });

  expect((await call()).statusCode).toBe(401);
  expect((await call('Bearer wrong')).statusCode).toBe(401);
  expect(later).toHaveLength(0);
  expect((await call('Bearer job-token')).statusCode).toBe(202);
  await Promise.all(later);
  expect((await db.query('SELECT * FROM conversations')).rows).toHaveLength(1);
  expect(logs.filter((e) => e.job)).toEqual([]);
});

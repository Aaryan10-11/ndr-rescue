import { expect, test } from 'vitest';
import { makeApp } from './helpers.ts';
import { playSample, samples } from './play-sample.ts';

test('the scorer notices a wrong outcome of every kind', async () => {
  const app = await makeApp();
  const first = (action: string) => samples.find((s) => s.gold.action === action)!;
  const changes: Record<string, object> = {
    reattempt: { slot: 'midnight' }, address_update: { pincode: '000000' }, prepaid: { action: 'rto' }, rto: { action: 'no_promise' },
    opt_out: { action: 'close_politely' }, no_reply: { action: 'reattempt', day_offset: 1, slot: 'morning' },
    close_politely: { action: 'opt_out' }, redirect: { action: 'close_politely' }, no_promise: { action: 'prepaid' },
  };
  for (const [action, change] of Object.entries(changes)) {
    const sample = first(action);
    const { wrong } = await playSample(app, { ...sample, gold: { ...sample.gold, ...change } });
    expect(wrong, action).not.toEqual([]);
  }
  await app.db.close();
});

import { expect, test } from 'vitest';
import { makeApp } from './helpers.ts';
import { playSample, samples } from './play-sample.ts';

/** The samples are split over a few files so they run at the same time. */
export const playSamples = (part: number, parts: number) => test(`sample conversations, part ${part} of ${parts}`, { timeout: 60_000 }, async () => {
  expect(samples).toHaveLength(300);
  const app = await makeApp();
  app.tms.loseEveryNthWrite = 3;
  const failures: string[] = [];
  for (const s of samples.filter((_, i) => i % parts === part - 1)) {
    const { wrong, replies } = await playSample(app, s);
    for (const why of wrong) failures.push(`${s.conversation_id} ${s.gold.action} [${s.language}]: ${why} | ${s.customer_turns.join(' / ')} | ${replies.join(' / ')}`);
  }
  await app.db.close();
  expect(failures).toEqual([]);
});

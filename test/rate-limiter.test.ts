import { expect, test } from 'vitest';
import { RateLimiter } from '../src/tms/rate-limiter.ts';
import { FakeClock } from './helpers.ts';

test('never starts more than the limit in any window', async () => {
  const clock = new FakeClock();
  const limiter = new RateLimiter({ clock });
  const starts: number[] = [];
  await Promise.all(Array.from({ length: 95 }, () => limiter.acquire().then(() => starts.push(clock.now()))));
  expect(starts).toHaveLength(95);
  for (const t of starts) expect(starts.filter((s) => s > t - 60_000 && s <= t).length).toBeLessThanOrEqual(30);
});

test('background work leaves room for live chats', async () => {
  const clock = new FakeClock();
  const limiter = new RateLimiter({ clock });
  const begin = clock.now();
  const background: number[] = [];
  const all = Array.from({ length: 25 }, () => limiter.acquire('background').then(() => background.push(clock.now())));
  const live = limiter.acquire('live').then(() => clock.now());
  expect(await live).toBe(begin);
  await Promise.all(all);
  expect(background.filter((t) => t - begin < 60_000).length).toBeLessThanOrEqual(20);
});

test('waits out a server pause', async () => {
  const clock = new FakeClock();
  const limiter = new RateLimiter({ clock });
  const begin = clock.now();
  limiter.pauseFor(34_000);
  await limiter.acquire();
  expect(clock.now() - begin).toBeGreaterThanOrEqual(34_000);
});

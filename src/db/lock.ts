import { randomUUID } from 'node:crypto';
import type { Db } from './db.ts';

const HOLD_SECONDS = 20, RENEW_MS = 5_000, RETRY_MS = 100;

/**
 * Runs `work` while no other copy of the app runs work with the same name. The lock is renewed while we
 * work and expires by itself, so a copy that dies blocks a chat for at most 20 seconds.
 * A row and not a Postgres advisory lock: those do not work through Neon's connection pooler.
 */
export async function withLock<T>(db: Db, name: string, work: () => Promise<T>): Promise<T> {
  const holder = randomUUID();
  for (;;) {
    const { rows } = await db.query(
      `INSERT INTO locks (name, holder, expires_at) VALUES ($1, $2, now() + make_interval(secs => ${HOLD_SECONDS}))
       ON CONFLICT (name) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at
       WHERE locks.expires_at < now() RETURNING name`, [name, holder]);
    if (rows.length) break;
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
  const renew = setInterval(() => {
    db.query(`UPDATE locks SET expires_at = now() + make_interval(secs => ${HOLD_SECONDS}) WHERE name = $1 AND holder = $2`, [name, holder]).catch(() => {});
  }, RENEW_MS);
  try { return await work(); } finally {
    clearInterval(renew);
    await db.query('DELETE FROM locks WHERE name = $1 AND holder = $2', [name, holder]).catch(() => {}); // Otherwise it expires.
  }
}

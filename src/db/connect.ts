import type { Db } from './db.ts';

/** Postgres when DATABASE_URL is set. Otherwise a local database in .data, so no setup is needed. */
export async function connect(databaseUrl: string | null): Promise<{ db: Db; close: () => Promise<void> }> {
  if (!databaseUrl) {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite('.data');
    return { db, close: () => db.close() };
  }
  const { Pool, types } = (await import('pg')).default;
  types.setTypeParser(20, String); // BIGINT stays text.
  const pool = new Pool({ connectionString: databaseUrl, max: 10 });
  pool.on('error', () => {}); // A dropped idle connection is replaced on the next query.
  return { db: { query: (sql, params) => pool.query(sql, params) as never }, close: () => pool.end() };
}

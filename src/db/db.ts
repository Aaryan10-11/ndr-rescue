import { readFile } from 'node:fs/promises';

/** The small part of a Postgres client we use. Both pg and PGlite fit it. */
export interface Db {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

/**
 * Runs schema.sql as one statement, all or nothing. The lock makes copies that start together take turns:
 * without it Postgres can fail when two create the same table.
 */
export async function migrate(db: Db): Promise<void> {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await db.query(`DO $migrate$ BEGIN PERFORM pg_advisory_xact_lock(7201);\n${sql}\nEND $migrate$`);
}

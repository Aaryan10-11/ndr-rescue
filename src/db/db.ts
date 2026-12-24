import { readFile } from 'node:fs/promises';

/** The small part of a Postgres client we use. Both pg and PGlite fit it. */
export interface Db {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

/** Runs one statement at a time because pg and PGlite differ on multi-statement queries. */
export async function migrate(db: Db): Promise<void> {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  const statements = sql.replace(/^\s*--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
  for (const statement of statements) await db.query(statement);
}

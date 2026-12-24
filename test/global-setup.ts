import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { migrate } from '../src/db/db.ts';

/** Creating a Postgres takes seconds, so it is done once and every test file starts from a copy. */
export default async function setup() {
  const db = new PGlite();
  await migrate(db);
  await migrate(db); // Running it again must be harmless.
  const folder = await mkdtemp(join(tmpdir(), 'ndr-rescue-'));
  process.env.TEST_DB = join(folder, 'db.tar');
  await writeFile(process.env.TEST_DB, Buffer.from(await (await db.dumpDataDir('none')).arrayBuffer()));
  await db.close();
  return () => rm(folder, { recursive: true });
}

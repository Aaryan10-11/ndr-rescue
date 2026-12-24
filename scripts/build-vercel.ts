/** Packs the app into .vercel/output, the folder format Vercel deploys. Run it with `npm run build:vercel`. */
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const out = '.vercel/output', server = `${out}/functions/server.func`;
await rm(out, { recursive: true, force: true });
await mkdir(server, { recursive: true });
await cp('dist', `${out}/static`, { recursive: true });

await build({
  entryPoints: ['src/vercel.ts'], outfile: `${server}/index.js`,
  bundle: true, platform: 'node', format: 'esm', target: 'node24', logLevel: 'warning',
  external: ['@electric-sql/pglite', 'pg-native'], // The local database and an optional speed-up. Neither is used on Vercel.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});
await cp('src/db/schema.sql', `${server}/schema.sql`);
await writeFile(`${server}/package.json`, '{"type":"module"}');

const json = (path: string, value: unknown) => writeFile(`${out}/${path}`, JSON.stringify(value, null, 2));
await json('functions/server.func/.vc-config.json', {
  runtime: 'nodejs24.x', handler: 'index.js', launcherType: 'Nodejs', shouldAddHelpers: false,
  regions: ['sin1'], // Singapore, next to the database.
  maxDuration: 300,
});
await json('config.json', {
  version: 3,
  routes: [
    // The same headers as in app.ts: a chat link is a secret and must not leak to other sites.
    { src: '/(.*)', headers: { 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' }, continue: true },
    { handle: 'filesystem' },
    { src: '/chat/[^/]+', dest: '/index.html' },
    { src: '/(.*)', dest: '/server' },
  ],
});

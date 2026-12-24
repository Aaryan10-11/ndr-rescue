import { expect, test } from 'vitest';
import { readConfig } from '../src/config.ts';

const local = { TMS_BASE_URL: 'https://tms.test', TMS_API_KEY: 'key', CONSOLE_PASSWORD: 'password' };

test('runs locally without a database address', () => {
  expect(readConfig(local).databaseUrl).toBeNull();
});

test('refuses to start on a host that would forget opt-outs or tester keys', () => {
  const host = { ...local, NODE_ENV: 'production' };
  expect(() => readConfig({ ...host, APP_SECRET: 'secret' })).toThrow('Set DATABASE_URL');
  expect(() => readConfig({ ...host, DATABASE_URL: 'postgres://db' })).toThrow('Set APP_SECRET');
  expect(readConfig({ ...host, DATABASE_URL: 'postgres://db', APP_SECRET: 'secret' }).databaseUrl).toBe('postgres://db');
});

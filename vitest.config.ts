import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['test/**/*.test.ts'], globalSetup: './test/global-setup.ts', maxWorkers: 6, hookTimeout: 30_000, testTimeout: 15_000 },
});

import { defineConfig } from 'vitest/config';

/** Separate config so `npm test` stays fast. Run with `npm run bench` or `npm run tune`. */
export default defineConfig({
  test: {
    include: ['bench/**/*.test.ts'],
    environment: 'node',
    testTimeout: 600_000,
  },
});

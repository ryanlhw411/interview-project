import { defineConfig } from 'vitest/config';

// Tests against a real Postgres (start it with: docker compose up db).
// Run with: npm run test:integration
export default defineConfig({
  test: {
    include: ['test/integration/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
});

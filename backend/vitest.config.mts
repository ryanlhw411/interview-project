import { defineConfig } from 'vitest/config';

// Fast tests with no database. Run with: npm test
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/integration/**'],
  },
});

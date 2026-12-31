import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/e2e',
  // Playwright clears its output on startup. Preserve sibling benchmark runs.
  outputDir: 'test-results/playwright',
  workers: 1,
  timeout: 30000,
});

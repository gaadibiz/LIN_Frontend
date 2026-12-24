import { defineConfig } from '@playwright/test';

// Plain logic tests: no browser and no server, unlike playwright.config.ts.
export default defineConfig({
  testDir: './tests/unit',
  fullyParallel: true,
  reporter: 'list',
});

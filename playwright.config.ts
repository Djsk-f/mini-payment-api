import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e-playwright',
  timeout: 60000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:3000',
  },
  webServer: {
    command: 'npm run start',
    url: 'http://localhost:3000/api/docs',
    reuseExistingServer: true,
    timeout: 120000,
  },
});

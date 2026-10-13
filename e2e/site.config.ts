import { defineConfig, devices } from '@playwright/test'

process.env.SITE_PORT ??= '4322'

/**
 * Browser tests of the built public site: site-server.ts seeds content in two languages, builds apps/site
 * against the API and serves it. Run from the root: `pnpm test:site` (builds the admin first).
 */
export default defineConfig({
  testDir: 'site-tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never', outputFolder: 'site-report' }]] : 'list',
  use: {
    baseURL: `http://localhost:${process.env.SITE_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  globalTeardown: './site-teardown.ts',
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node --import tsx site-server.ts',
    url: `http://localhost:${process.env.SITE_PORT}/`,
    reuseExistingServer: false,
    // Building the site's Docker images (SITE_IMAGES=1) takes minutes more.
    timeout: process.env.SITE_IMAGES === '1' ? 1_500_000 : 300_000,
    stdout: 'pipe'
  }
})

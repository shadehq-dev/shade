import { defineConfig, devices } from '@playwright/test'
import { portOffset } from '../scripts/test-slot.mjs'

// 4322 in test slot 0, 100 higher per slot (scripts/test-slot.mjs).
process.env.SITE_PORT ??= String(4322 + portOffset())

/**
 * The base of site browser tests: site-server.ts seeds content in two languages, builds SHADE's site (`shade-site`)
 * against the API and serves it. `shade-site` and the plugins use it through plugin-config.ts (`siteE2eConfig`,
 * `pluginSiteE2eConfig`); SHADE itself has no site tests since its site moved out (decision 0047).
 */
export default defineConfig({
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

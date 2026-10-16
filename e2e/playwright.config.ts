import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { defineConfig, devices } from '@playwright/test'

// Generated once per run in the runner; workers inherit the environment, so they see the same values.
process.env.E2E_PORT ??= '4310'
process.env.E2E_ADMIN_EMAIL ??= 'admin@shade.test'
process.env.E2E_ADMIN_PASSWORD ??= randomBytes(18).toString('base64url')

// localhost, not 127.0.0.1: passkeys (WebAuthn) need a host name.
const baseURL = `http://localhost:${process.env.E2E_PORT}`

/**
 * Browser tests against the built admin and a fresh database (see server.ts).
 * Run from the root: `pnpm test:e2e` (builds the admin first).
 */
export default defineConfig({
  testDir: 'tests',
  // One database for the whole run; tests create their own uniquely named data.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], storageState: fileURLToPath(new URL('.auth/admin.json', import.meta.url)) },
      dependencies: ['setup']
    }
  ],
  webServer: {
    command: 'node --import tsx server.ts',
    url: `${baseURL}/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe'
  }
})

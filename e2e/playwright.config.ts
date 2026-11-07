import { randomBytes } from 'node:crypto'
import { defineConfig, devices } from '@playwright/test'
import { E2E_WORKERS, e2eBaseUrl, e2ePort } from './servers'

// Generated once per run in the runner; workers and servers inherit the environment, so they see the same values.
process.env.E2E_ADMIN_EMAIL ??= 'admin@shade.test'
process.env.E2E_ADMIN_PASSWORD ??= randomBytes(18).toString('base64url')

/**
 * The specs by area, so CI runs the areas side by side (E2E_AREA; .github/workflows/ci.yml): `render` (the renderers in
 * a real browser), `plugins` (installing, approving and running plugins, their places in the admin) and `admin`, every
 * other spec. Each spec is in exactly one area; without E2E_AREA every spec runs.
 */
const AREAS: Record<string, RegExp> = {
  render: /[\\/]render-[^\\/]+\.spec\.ts$/,
  plugins: /[\\/](plugins|plugins-[^\\/]+|slots)\.spec\.ts$/
}
const area = process.env.E2E_AREA
if (area !== undefined && area !== 'admin' && !Object.hasOwn(AREAS, area)) throw new Error(`E2E_AREA must be admin, ${Object.keys(AREAS).join(' or ')}, not "${area}"`)
const inArea = area === undefined ? {} : area === 'admin' ? { testIgnore: Object.values(AREAS) } : { testMatch: AREAS[area] }

/**
 * Browser tests against the built admin, on E2E_WORKERS workers at once (default 3), each with a server and a fresh
 * database of its own (servers.ts, server.ts); the specs import `test` from test.ts, which points each worker at its
 * server. Run from the root: `pnpm test:e2e` (builds the admin first), or `pnpm test:e2e:run <spec>`.
 */
export default defineConfig({
  testDir: 'tests',
  // A file runs on one worker, from top to bottom: tests in a file may build on each other.
  fullyParallel: false,
  workers: E2E_WORKERS,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // A CI runner is about twice as slow as a developer's machine (four cores for the servers, their databases and the
  // browsers): a test and each assertion get twice the time there, so a slow runner isn't read as a failure.
  timeout: process.env.CI ? 60_000 : 30_000,
  expect: { timeout: process.env.CI ? 10_000 : 5_000 },
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'], ...inArea }
  ],
  // One server per worker (servers.ts). The one whose admin has an address of its own starts with its spec.
  webServer: Array.from({ length: E2E_WORKERS }, (_, index) => ({
    command: 'node --import tsx server.ts',
    url: `${e2eBaseUrl(index)}/health`,
    env: { ...process.env as Record<string, string>, E2E_SERVER: String(index), E2E_SERVER_PORT: String(e2ePort(index)) },
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: 'pipe' as const,
    stderr: 'pipe' as const
  }))
})

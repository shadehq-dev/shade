import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PlaywrightTestConfig } from '@playwright/test'
import admin from './playwright.config.ts'
import { e2eAuthFile, e2eBaseUrl } from './servers.ts'
import site from './site.config.ts'

/*
 * Playwright configs for a module's own browser tests (decision 0011), against SHADE's test instance with the module
 * installed as a package (modules.ts). In a module repository, inside the SHADE workspace:
 *
 *   // e2e/playwright.config.ts
 *   import { moduleE2eConfig } from '@shadestack/e2e/module-config'
 *   export default moduleE2eConfig(new URL('..', import.meta.url))
 *
 * Its tests are `e2e/*.spec.ts` (the admin, signed in as the test admin) and `e2e/site/*.spec.ts` (the built site,
 * `moduleSiteE2eConfig`), with `e2e/site-seed.ts` for the site's content. Build the admin and the API first
 * (`pnpm --dir shade build`), as for SHADE's own browser tests.
 */
const here = fileURLToPath(new URL('.', import.meta.url))

/** Other modules a site's tests install first, each its folder (decision 0012: the module that keeps the website's pages). */
export interface SiteE2eOptions {
  plugins?: readonly (URL | string)[]
  /** `cloudflare`: the site built for Cloudflare and served by its Worker on workerd (`wrangler dev`, plan FK1). */
  host?: 'cloudflare'
  /**
   * The modules' outside providers the site tests' stand-ins answer, by `<module>.<provider>`: `{ '<module>.mollie':
   * 'mollie' }` points that module's Mollie at the stand-in for Mollie's API (`fake-mollie.ts`), through
   * SHADE_PROVIDER_URLS (decision 0013 point 3).
   */
  standIns?: Readonly<Record<string, 'mollie'>>
}

const folderOf = (dir: URL | string) => (typeof dir === 'string' ? dir : fileURLToPath(dir))
/** SHADE_E2E_PLUGINS for these folders, in order: their content is seeded in this order too (modules.ts). */
const moduleList = (folders: readonly (URL | string)[]) => folders.map(folderOf).join(',')

/**
 * The admin: SHADE's sign-in first, then the module's `e2e/*.spec.ts`. One worker and one server (servers.ts, server
 * 0): a module's specs import `@playwright/test` itself, so its address and session are set here. `plugins`: the
 * modules it builds on, installed as packages first (switched off, like the module itself: a test switches them on).
 */
export function moduleE2eConfig(moduleDir: URL | string, options: SiteE2eOptions = {}): PlaywrightTestConfig {
  const dir = folderOf(moduleDir)
  // The setup in the workers signs in on as many servers as there are: one.
  process.env.E2E_WORKERS = '1'
  const [server] = admin.webServer as NonNullable<PlaywrightTestConfig['webServer']> & unknown[]
  return {
    ...admin,
    workers: 1,
    testDir: join(dir, 'e2e'),
    outputDir: join(dir, 'e2e', 'test-results'),
    projects: [
      { name: 'setup', testDir: join(here, 'tests'), testMatch: /auth\.setup\.ts/ },
      {
        name: 'chromium',
        testDir: join(dir, 'e2e'),
        testMatch: /\.spec\.ts$/,
        testIgnore: /[\\/]site[\\/]/,
        use: { ...admin.projects![1]!.use, baseURL: e2eBaseUrl(0), storageState: e2eAuthFile(0) },
        dependencies: ['setup']
      }
    ],
    webServer: { ...server as object, command: `node "${join(here, 'server.ts')}"`, cwd: here, env: { ...process.env as Record<string, string>, E2E_SERVER: '0', E2E_WORKERS: '1', SHADE_E2E_PLUGINS: moduleList([...(options.plugins ?? []), dir]) } }
  }
}

/**
 * SHADE's own site (`shade-site`, decision 0016): its browser tests in `e2e/`, against the test instance with the generic
 * content, the site built from that folder. Its pages are a module's (decision 0012): `plugins` names the folders to
 * install as packages, switched on, with their `e2e/site-seed.ts` content (the website module's, next to the site in
 * the SHADE workspace), as SHADE_E2E_PLUGINS does. The workspace's `pnpm test:site` runs them.
 */
export function siteE2eConfig(siteDir: URL | string, options: SiteE2eOptions = {}): PlaywrightTestConfig {
  const dir = folderOf(siteDir)
  return {
    ...site,
    testDir: join(dir, 'e2e'),
    outputDir: join(dir, 'e2e', 'test-results'),
    reporter: process.env.CI ? [['github'], ['html', { open: 'never', outputFolder: join(dir, 'e2e', 'report') }]] : 'list',
    globalTeardown: join(here, 'site-teardown.ts'),
    webServer: { ...site.webServer as object, command: `node "${join(here, 'site-server.ts')}"`, cwd: here, env: { ...process.env as Record<string, string>, SHADE_SITE_DIR: dir, SHADE_E2E_PLUGINS: moduleList(options.plugins ?? []), ...(options.host ? { SITE_HOST: options.host } : {}) } }
  }
}

/**
 * The built site: SHADE's site, with the module installed and its `e2e/site-seed.ts` content; tests in `e2e/site/`.
 * `plugins`: the modules it builds its pages on, installed and seeded first (the website module's folder).
 */
export function moduleSiteE2eConfig(moduleDir: URL | string, options: SiteE2eOptions = {}): PlaywrightTestConfig {
  const dir = folderOf(moduleDir)
  return {
    ...site,
    testDir: join(dir, 'e2e', 'site'),
    outputDir: join(dir, 'e2e', 'test-results'),
    globalTeardown: join(here, 'site-teardown.ts'),
    webServer: { ...site.webServer as object, command: `node "${join(here, 'site-server.ts')}"`, cwd: here, env: { ...process.env as Record<string, string>, SHADE_E2E_PLUGINS: moduleList([...(options.plugins ?? []), dir]), E2E_STAND_INS: JSON.stringify(options.standIns ?? {}) } }
  }
}

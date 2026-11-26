import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PlaywrightTestConfig } from '@playwright/test'
import admin from './playwright.config.ts'
import { e2eAuthFile, e2eBaseUrl } from './servers.ts'
import site from './site.config.ts'

/*
 * Playwright configs for a plugin's own browser tests (decision 0011), against SHADE's test instance with the plugin
 * installed as a package (plugins.ts). In a plugin repository, inside the SHADE workspace:
 *
 *   // e2e/playwright.config.ts
 *   import { pluginE2eConfig } from '@shadestack/e2e/plugin-config'
 *   export default pluginE2eConfig(new URL('..', import.meta.url))
 *
 * Its tests are `e2e/*.spec.ts` (the admin, signed in as the test admin) and `e2e/site/*.spec.ts` (the built site,
 * `pluginSiteE2eConfig`), with `e2e/site-seed.ts` for the site's content. Build the admin and the API first
 * (`pnpm --dir shade build`), as for SHADE's own browser tests.
 */
const here = fileURLToPath(new URL('.', import.meta.url))

/** Other plugins a site's tests install first, each its folder (decision 0012: the plugin that keeps the website's pages). */
export interface SiteE2eOptions {
  plugins?: readonly (URL | string)[]
  /** `cloudflare`: the site built for Cloudflare and served by its Worker on workerd (`wrangler dev`, plan FK1). */
  host?: 'cloudflare'
  /**
   * The plugins' outside providers the site tests' stand-ins answer, by `<plugin>.<provider>`: `{ '<plugin>.mollie':
   * 'mollie' }` points that plugin's Mollie at the stand-in for Mollie's API (`fake-mollie.ts`), through
   * SHADE_PROVIDER_URLS (decision 0013 point 3).
   */
  standIns?: Readonly<Record<string, 'mollie'>>
}

const folderOf = (dir: URL | string) => (typeof dir === 'string' ? dir : fileURLToPath(dir))
/** SHADE_E2E_PLUGINS for these folders, in order: their content is seeded in this order too (plugins.ts). */
const pluginList = (folders: readonly (URL | string)[]) => folders.map(folderOf).join(',')

/**
 * The admin: SHADE's sign-in first, then the plugin's `e2e/*.spec.ts`. One worker and one server (servers.ts, server
 * 0): a plugin's specs import `@playwright/test` itself, so its address and session are set here. `plugins`: the
 * plugins it builds on, installed as packages first (switched off, like the plugin itself: a test switches them on).
 */
export function pluginE2eConfig(pluginDir: URL | string, options: SiteE2eOptions = {}): PlaywrightTestConfig {
  const dir = folderOf(pluginDir)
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
    webServer: { ...server as object, command: `node "${join(here, 'server.ts')}"`, cwd: here, env: { ...process.env as Record<string, string>, E2E_SERVER: '0', E2E_WORKERS: '1', SHADE_E2E_PLUGINS: pluginList([...(options.plugins ?? []), dir]) } }
  }
}

/**
 * SHADE's own site (`shade-site`, decision 0016): its browser tests in `e2e/`, against the test instance with the generic
 * content, the site built from that folder. Its pages are a plugin's (decision 0012): `plugins` names the folders to
 * install as packages, switched on, with their `e2e/site-seed.ts` content (the website plugin's, next to the site in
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
    webServer: { ...site.webServer as object, command: `node "${join(here, 'site-server.ts')}"`, cwd: here, env: { ...process.env as Record<string, string>, SHADE_SITE_DIR: dir, SHADE_E2E_PLUGINS: pluginList(options.plugins ?? []), ...(options.host ? { SITE_HOST: options.host } : {}) } }
  }
}

/**
 * The built site: SHADE's site, with the plugin installed and its `e2e/site-seed.ts` content; tests in `e2e/site/`.
 * `plugins`: the plugins it builds its pages on, installed and seeded first (the website plugin's folder).
 */
export function pluginSiteE2eConfig(pluginDir: URL | string, options: SiteE2eOptions = {}): PlaywrightTestConfig {
  const dir = folderOf(pluginDir)
  return {
    ...site,
    testDir: join(dir, 'e2e', 'site'),
    outputDir: join(dir, 'e2e', 'test-results'),
    globalTeardown: join(here, 'site-teardown.ts'),
    webServer: { ...site.webServer as object, command: `node "${join(here, 'site-server.ts')}"`, cwd: here, env: { ...process.env as Record<string, string>, SHADE_E2E_PLUGINS: pluginList([...(options.plugins ?? []), dir]), E2E_STAND_INS: JSON.stringify(options.standIns ?? {}) } }
  }
}

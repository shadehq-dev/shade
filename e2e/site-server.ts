/**
 * The test instance and SHADE's site on it, for site browser tests (site.config.ts): `shade-site`'s own, and the plugins'.
 * 1. A fresh database `<db>_site` (a copy of the slot's migrated template, kernel/db/testing.ts) with an admin, a read
 *    token, the site's settings in Dutch and English, an image, a price list, a server package, and a
 *    visitor. The pages, their
 *    navigation and footer, the theme and the redirects are a plugin's (decision 0012): the website plugin's
 *    `e2e/site-seed.ts` makes them once the API has loaded it (the site's own tests install it, siteE2eConfig).
 * 2. The built API (`pnpm --filter @shadestack/api build` first; it serves the built admin too).
 * 3. `astro build` of SHADE's site (`shade-site`, decision 0016) against that API, then `astro preview` on
 *    SITE_PORT. The site is found at SHADE_SITE_DIR, else next to SHADE (`site/` in the SHADE workspace).
 *    With SITE_HOST=cloudflare (plan FK1): built for Cloudflare (`SHADE_STATIC_HOST`, islands sealed with a
 *    `SHADE_ISLAND_SECRET` of this run), served by the site's Worker on workerd (`wrangler dev`, as the site's
 *    `preview:cloudflare`) on SITE_PORT, and its islands by the site's Node server (`astro preview`) at its own
 *    address, SITE_ISLAND_PORT (`SHADE_ISLAND_URL`), as on the instance.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { followPublicPaths, resetPermissions } from '@shadestack/core/testing'
import { createDb } from '@shadestack/core/db'
import { asTestRole, copyOfTemplate } from '@shadestack/core/db/testing'

import { PACKAGE_TEST_KEY } from './fixtures/trusted-keys.ts'
import { packE2ePlugins, registerE2ePlugins, seedE2ePluginSites } from './plugins.ts'
import { seedSiteContent, siteSeedContext } from './site-content.ts'
import { PREVIEW_FILE, SITE_TOKEN_FILE } from './site-paths.ts'
import { startFakeMollie } from './fake-mollie.ts'
import { startSiteImages } from './site-images.ts'
import { ensureTestDatabase, testDatabaseUrl } from '../scripts/test-database.mjs'
import { ensureTestRedis, testRedisUrl } from '../scripts/test-redis.mjs'
import { nameSuffix, portOffset, testSlot } from '../scripts/test-slot.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
/** The Postgres server of the run: E2E_DATABASE_URL, else the tests' server (the test container, started if needed). */
function testServer(): string {
  if (process.env.E2E_DATABASE_URL) return process.env.E2E_DATABASE_URL
  ensureTestDatabase()
  return testDatabaseUrl()
}
/** The run's Redis (decision 0007: the API refuses to start without one): E2E_REDIS_URL, else the tests' (test-redis.mjs). */
function testRedis(): string {
  if (process.env.E2E_REDIS_URL) return process.env.E2E_REDIS_URL
  ensureTestRedis()
  return testRedisUrl()
}
/** SHADE's site (`shade-site`): SHADE_SITE_DIR, else `site/` next to SHADE, as in the SHADE workspace. */
const siteDir = resolve(process.env.SHADE_SITE_DIR ?? join(root, '..', 'site'))
const serverEntry = `${root}apps/api/dist/server.mjs`
const uploads = `${root}e2e/.data/site-uploads`
// Above the browser tests' own servers (4310 and on, servers.ts), so a site run and SHADE's run never share a port;
// 100 higher per test slot (scripts/test-slot.mjs), so checkouts never share one either.
const apiPort = process.env.SITE_API_PORT ?? String(4341 + portOffset())
const sitePort = process.env.SITE_PORT ?? String(4322 + portOffset())
const molliePort = Number(process.env.SITE_MOLLIE_PORT ?? 4343 + portOffset())
const islandPort = process.env.SITE_ISLAND_PORT ?? String(4344 + portOffset())
const apiUrl = `http://localhost:${apiPort}`

/**
 * SHADE_PROVIDER_URLS for the stand-ins a plugin's site tests asked for (`E2E_STAND_INS`, `{ "<plugin>.<provider>":
 * "<stand-in>" }`): each key pointed at the stand-in's address here. A stand-in this harness has not is refused.
 */
function standInUrls(asked: string, standIns: Readonly<Record<string, string>>): string {
  return Object.entries(JSON.parse(asked) as Record<string, string>).map(([key, name]) => {
    if (!Object.hasOwn(standIns, name)) throw new Error(`E2E_STAND_INS names "${name}", which the site tests do not run (${Object.keys(standIns).join(', ')})`)
    return `${key}=${standIns[name]}`
  }).join(',')
}
const siteUrl = `http://localhost:${sitePort}`
const appSecret = randomBytes(48).toString('base64')

const children: ChildProcess[] = []
const stop = () => children.forEach(child => child.kill('SIGTERM'))
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
process.on('exit', stop)

/** The site's database, a fresh copy of the slot's migrated template (kernel/db/testing.ts). */
async function prepareDatabase(serverUrl: string): Promise<string> {
  return copyOfTemplate(serverUrl, `${new URL(serverUrl).pathname.slice(1) || 'shade'}_site${nameSuffix()}`, testSlot())
}

async function waitFor(url: string, timeoutMs = 60_000): Promise<void> {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    try {
      if ((await fetch(url)).ok) return
    } catch {
      // Not up yet.
    }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  throw new Error(`${url} did not come up`)
}

async function main(): Promise<void> {
  if (!existsSync(serverEntry)) throw new Error('The API is not built: run `node scripts/e2e-build.mjs` in SHADE first')
  if (!existsSync(join(siteDir, 'astro.config.mjs'))) throw new Error(`SHADE's site is not at ${siteDir}: run the site tests in the SHADE workspace (its site/ folder), or set SHADE_SITE_DIR`)
  const databaseUrl = await prepareDatabase(testServer())
  rmSync(uploads, { recursive: true, force: true })
  const { plugins, trustedKey } = await packE2ePlugins([`${root}shade/test/testing/fixtures/plugins/test-consent`])
  const instance = { apiUrl, siteUrl, appSecret, uploads }
  const content = await seedSiteContent(databaseUrl, plugins, instance)
  const { token } = content
  mkdirSync(dirname(PREVIEW_FILE), { recursive: true })
  // Test-only data for the site tests: a generated admin login of this throwaway database (the website plugin's
  // seed adds the home page's canvas link).
  writeFileSync(PREVIEW_FILE, JSON.stringify({ api: apiUrl, admin: content.admin, visitor: content.visitor }))
  // For trying a site image against this throwaway instance by hand (e2e/.data is never committed).
  writeFileSync(SITE_TOKEN_FILE, token)
  await startFakeMollie(molliePort)

  const startApi = (overrides: NodeJS.ProcessEnv = {}) => {
    const child = spawn(process.execPath, [serverEntry], { cwd: `${root}apps/api`, stdio: 'inherit', env: { ...apiEnv, ...overrides } })
    children.push(child)
    return child
  }
  const apiEnv: NodeJS.ProcessEnv = {
    ...process.env,
    SHADE_API_ROLE: 'all',
    HOST: '127.0.0.1',
    PORT: apiPort,
    MIGRATIONS_DIR: `${root}shade/kernel/db/migrations`,
    SHADE_API_URL: apiUrl,
    // As SHADE runs (decision 0007 point 9): the running role, which owns nothing; the owner migrates the plugins; the backup role reads for backups.
    DATABASE_URL: asTestRole(databaseUrl, 'app'),
    DATABASE_OWNER_URL: databaseUrl,
    DATABASE_BACKUP_URL: asTestRole(databaseUrl, 'backup'),
    REDIS_URL: testRedis(),
    // Its own keys on the test Redis, apart from the browser tests' servers (decision 0004 point 3).
    REDIS_PREFIX: 'shade-site-e2e:',
    APP_SECRET: appSecret,
    STORAGE_DRIVER: 'local',
    STORAGE_LOCAL_ROOT: uploads,
    MIGRATE_ON_START: 'true',
    // The packages' signatures (the dev-probe fixture's, and the ones packed for this run), and where they unpack.
    SHADE_TRUSTED_PLUGIN_KEYS: [PACKAGE_TEST_KEY, trustedKey].filter(Boolean).join(','),
    PLUGIN_PACKAGES_DIR: `${root}e2e/.data/site-plugin-packages`,
    // The plugins' providers the stand-ins answer (`standIns` of plugin-config.ts; operator-only, decision 0013 point 3).
    SHADE_PROVIDER_URLS: standInUrls(process.env.E2E_STAND_INS ?? '{}', { mollie: `http://localhost:${molliePort}/v2` })
  }
  startApi()
  await waitFor(`${apiUrl}/health`)
  // The installed plugins' tables exist once the API has loaded them: their data sources and collections join
  // this process's content model (loading them registers it, with the built-in collections), and their content goes
  // in now. Their actions are registered once, so the seed's own go first.
  resetPermissions()
  await registerE2ePlugins(plugins)
  const db = createDb(databaseUrl, { max: 1 })
  try {
    await seedE2ePluginSites(siteSeedContext(db, instance), plugins)
    // The site's addresses as publishing in the admin leaves them (plugins may count only these): the seeds publish
    // through the collection services in this process, where no plugin hears it.
    await followPublicPaths(siteSeedContext(db, instance))
  } finally {
    await db.$client.end()
  }

  const cloudflare = process.env.SITE_HOST === 'cloudflare'
  const islandSecret = randomBytes(32).toString('base64url')
  const siteEnv = {
    ...process.env,
    SHADE_API_URL: apiUrl,
    SHADE_API_TOKEN: token,
    SHADE_MEDIA_BASE_URL: `${apiUrl}/uploads`,
    ...(cloudflare ? { SHADE_STATIC_HOST: 'cloudflare', SHADE_ISLAND_SECRET: islandSecret, SHADE_ISLAND_URL: `http://localhost:${islandPort}` } : {})
  }
  const build = spawnSync('pnpm', ['run', 'build'], { cwd: siteDir, stdio: 'inherit', env: siteEnv, shell: true })
  if (build.status !== 0) throw new Error('The site build failed')
  // The Docker images of the site, for caddy.spec.ts (CI; locally with SITE_IMAGES=1).
  if (process.env.SITE_IMAGES === '1') {
    await startSiteImages({ siteDir, startApi, token, waitFor })
  }

  const serve = (args: string[]) => {
    const child = spawn('pnpm', args, { cwd: siteDir, stdio: 'inherit', env: { ...siteEnv, WRANGLER_SEND_METRICS: 'false' }, shell: true })
    children.push(child)
    child.on('exit', code => process.exit(code ?? 0))
  }
  if (cloudflare) {
    // The islands on the site's Node server, as on the instance; the static site on the Worker, forwarding off.
    serve(['exec', 'astro', 'preview', '--port', islandPort, '--host', '127.0.0.1'])
    await waitFor(`http://localhost:${islandPort}/`)
    serve(['exec', 'wrangler', 'dev', '--port', sitePort, '--ip', '127.0.0.1', '--show-interactive-dev-session=false'])
  } else {
    serve(['exec', 'astro', 'preview', '--port', sitePort, '--host', '127.0.0.1'])
  }
}

main().catch((error: unknown) => {
  console.error(error)
  stop()
  process.exit(1)
})

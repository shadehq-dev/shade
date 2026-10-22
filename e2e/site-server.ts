/**
 * The test instance and SHADE's site on it, for site browser tests (site.config.ts): `shade-site`'s own, and the plugins'.
 * 1. A fresh database `<db>_site` with an admin, a read token, the site's settings in Dutch and English, an image, a
 *    price list, two forms, an untrusted plugin's and a server package's blocks, and a visitor. The pages, their
 *    navigation and footer, the theme and the redirects are a plugin's (decision 0013): the website plugin's
 *    `e2e/site-seed.ts` makes them once the API has loaded it (the site's own tests install it, siteE2eConfig).
 * 2. The built API (`pnpm --filter @shadestack/api build` first; it serves the built admin too).
 * 3. `astro build` of SHADE's site (`shade-site`, decision 0017) against that API, then `astro preview` on
 *    SITE_PORT. The site is found at SHADE_SITE_DIR, else next to SHADE (`site/` in the SHADE workspace).
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getBlock, registerBlock, setRuntimeBlocks } from '@shadestack/core/blocks'
import {
  createApiToken,
  createLocalStorage,
  createPreviewTokens,
  createVault,
  followPublicPaths,
  updateEmailSettings,
  createVisitorAuth,
  updateVisitorAccountSettings,
  createUser,
  noopHooks,
  pluginBlockDefinition,
  publishEntry,
  createEntry,
  registerCollectionActions,
  resetPermissions,
  SYSTEM_ACTOR_ID,
  updateMedia,
  updateSettings,
  uploadMedia,
  type ServiceContext
} from '@shadestack/core/services'
import { builtinCollections, registerCollections } from '@shadestack/core/collections'
import { createDb, runMigrations, type Database } from '@shadestack/core/db'
import * as tables from '@shadestack/core/tables'

import { helloBlock } from '../shade/kernel/plugins/fixtures/package-probe/shared/block'
import { PACKAGE_TEST_KEY } from './fixtures/trusted-keys'
import { installE2ePlugins, packE2ePlugins, registerE2ePlugins, seedE2ePluginSites, type E2ePlugin } from './plugins'
import { PREVIEW_FILE, SITE_TOKEN_FILE } from './site-paths'
import { startFakeMollie } from './fake-mollie'
import { startSiteImages } from './site-images'
import { ensureTestDatabase, testDatabaseUrl } from '../scripts/test-database.mjs'
import { ensureTestRedis, testRedisUrl } from '../scripts/test-redis.mjs'
import { nameSuffix, portOffset } from '../scripts/test-slot.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
/** The Postgres server of the run: E2E_DATABASE_URL, else the tests' server (the test container, started if needed). */
function testServer(): string {
  if (process.env.E2E_DATABASE_URL) return process.env.E2E_DATABASE_URL
  ensureTestDatabase()
  return testDatabaseUrl()
}
/** The run's Redis (decision 0003: the API refuses to start without one): E2E_REDIS_URL, else the tests' (test-redis.mjs). */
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
const apiUrl = `http://localhost:${apiPort}`
const siteUrl = `http://localhost:${sitePort}`
const appSecret = randomBytes(48).toString('base64')

const children: ChildProcess[] = []
const stop = () => children.forEach(child => child.kill('SIGTERM'))
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
process.on('exit', stop)

async function prepareDatabase(serverUrl: string): Promise<string> {
  const url = new URL(serverUrl)
  const name = `${url.pathname.slice(1) || 'shade'}_site${nameSuffix()}`
  const server = createDb(serverUrl, { max: 1 })
  try {
    await server.$client.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
    await server.$client.unsafe(`CREATE DATABASE "${name}"`)
  } finally {
    await server.$client.end()
  }
  url.pathname = `/${name}`
  return url.toString()
}

/** The context the seeds run in: an admin, the site's uploads, and the API's own vault. */
function seedContext(db: Database): ServiceContext {
  return {
    db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Site test' },
    via: 'cli',
    storage: createLocalStorage({ root: uploads, publicBaseUrl: `${apiUrl}/uploads` }),
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    // The API's own vault, so the email and payment settings it reads are the ones sealed here.
    vault: createVault(appSecret, 'shade:plugin-settings'),
    // And its preview tokens, so a plugin's seed makes preview links the API accepts.
    previews: createPreviewTokens(appSecret)
  }
}

/** Seeds the content and returns a read token for the build. */
async function seed(databaseUrl: string, plugins: readonly E2ePlugin[]): Promise<string> {
  // The built-in content model; the installed plugins' collections join it once the API made their tables.
  registerCollections(builtinCollections)
  registerCollectionActions(builtinCollections)
  const db = createDb(databaseUrl, { max: 1 })
  const ctx = seedContext(db)
  try {
    await runMigrations(db, `${root}shade/kernel/db/migrations`)
    const password = randomBytes(18).toString('base64url')
    const admin = await createUser(ctx, { email: 'site@shade.test', name: 'Site Admin', role: 'admin', password })
    await updateSettings(ctx, {
      siteName: 'Voorbeeld',
      siteUrl,
      languages: { default: 'nl', others: [{ code: 'en', visible: true }] },
      defaultSeo: { titleTemplate: '%s · Voorbeeld', description: 'Het voorbeeld van SHADE', image: null },
      // English pages get their own site name and title template (known issue 3.7).
      translations: { en: { siteName: 'Example', titleTemplate: '%s · Example' } }
    })
    const image = await uploadMedia(ctx, { filename: 'sky.png', data: new Uint8Array(readFileSync(`${root}e2e/fixtures/sky.png`)) })
    await updateMedia(ctx, image.id, { alt: 'Een blauwe lucht', translations: { en: { alt: 'A blue sky' } } })
    const picture = { mediaId: image.id }
    // The default social image: shared links show it (absolute URL in og:image).
    await updateSettings(ctx, { defaultSeo: { titleTemplate: '%s · Voorbeeld', description: 'Het voorbeeld van SHADE', image: picture } })
    // A price list, for the website's Download block.
    await uploadMedia(ctx, { filename: 'prijslijst.pdf', data: new Uint8Array(readFileSync(`${root}e2e/fixtures/prijslijst.pdf`)) })

    // A contact form from the form builder (decision 0010): email set up (to a host that does not exist: submissions
    // are kept, the notification waits for a retry); the website plugin puts it on the about page.
    await updateEmailSettings(ctx, { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.mail.invalid', port: 587, secure: false, username: '' } })
    const contactForm = await createEntry(ctx, 'forms', { data: {
      title: 'Contact',
      fields: [{ label: 'Naam', type: 'text', required: true }, { label: 'E-mail', type: 'email', required: true }, { label: 'Bericht', type: 'textarea', required: true }],
      submitLabel: 'Verstuur',
      successMessage: 'Bedankt, we antwoorden snel.',
      consent: 'Ik ga akkoord met de privacyverklaring.',
      notify: 'info@voorbeeld.test'
    } })
    await publishEntry(ctx, 'forms', contactForm.id, {})
    // An untrusted plugin with a block built from existing blocks (decision 0007), switched on, on the website's
    // /afspraak. The API loads it from the database at start; here its block is registered so the page can be saved.
    const offerBlock = {
      name: 'offer',
      label: 'Offer',
      fields: [{ kind: 'text' as const, name: 'product', label: 'Product', required: true }, { kind: 'number' as const, name: 'price', label: 'Price' }],
      template: [{ id: 'cta', type: 'cta', variant: 'card', props: { headline: 'Nu: {{product}}', body: 'Voor maar € {{price}}', primaryLabel: 'Bekijk', primaryLink: null, secondaryLabel: '', secondaryLink: null } }]
    }
    await db.insert(tables.uploadedPlugins).values({
      name: 'offer-kit',
      version: '1.0.0',
      manifest: { format: 1, name: 'offer-kit', version: '1.0.0', description: 'Offer blocks', capabilities: [], routes: [], hooks: [], blocks: [offerBlock], adminPages: [] },
      code: 'export default { fetch() { return new Response("{}") } }'
    })
    await db.insert(tables.plugins).values({ name: 'offer-kit', enabled: true, settings: {} })
    setRuntimeBlocks([pluginBlockDefinition('offer-kit', offerBlock)])
    // A trusted plugin's server package (decision 0007), switched on, on /afspraak too: the site build fetches its block's
    // component from the API and compiles it with the site (roadmap 15.3). Registered here so the page can be saved.
    const probe = JSON.parse(readFileSync(`${root}e2e/fixtures/dev-probe-0.0.1.shade-plugin.json`, 'utf8')) as Record<string, unknown>
    await db.insert(tables.pluginPackages).values({ name: 'dev-probe', version: '0.0.1', package: probe, signedBy: 'shade-tests-packages' })
    await db.insert(tables.plugins).values({ name: 'dev-probe', enabled: true, settings: {} })
    if (!getBlock(helloBlock.type)) registerBlock(helloBlock)
    // Core's test-consent fixture (one consent category, so the site shows its banner) and a plugin repository's own
    // package (SHADE_E2E_PLUGINS), installed and switched on; their content is seeded once the API runs (plugins.ts).
    await installE2ePlugins(db, plugins, { enabled: true })
    // A form from the form builder, for the website's /aanmelden.
    const signUpForm = await createEntry(ctx, 'forms', { data: {
      title: 'Aanmelden open dag',
      fields: [{ label: 'Naam', type: 'text', required: true }, { label: 'Aantal personen', type: 'number', required: true }, { label: 'Dag', type: 'select', required: false, options: 'Zaterdag\nZondag' }],
      submitLabel: 'Aanmelden',
      successMessage: 'Je bent aangemeld.',
      notify: ''
    } })
    await publishEntry(ctx, 'forms', signUpForm.id, {})
    // Visitor accounts on, with one confirmed visitor (a generated password, like the admin's).
    await updateVisitorAccountSettings(ctx, { enabled: true })
    const visitorPassword = randomBytes(12).toString('base64url')
    const visitorAuth = createVisitorAuth({ db, secret: appSecret, baseURL: apiUrl, siteOrigin: async () => siteUrl, sendMail: async () => {} })
    await visitorAuth.api.signUpEmail({ body: { name: 'Ann de Vries', email: 'ann@voorbeeld.test', password: visitorPassword } })
    await db.update(tables.visitors).set({ emailVerified: true })

    mkdirSync(dirname(PREVIEW_FILE), { recursive: true })
    // Test-only data for the site tests: a generated admin login of this throwaway database (the website plugin's
    // seed adds the theme's preview link and the home page).
    writeFileSync(PREVIEW_FILE, JSON.stringify({
      api: apiUrl,
      admin: { email: admin.email, password },
      visitor: { email: 'ann@voorbeeld.test', password: visitorPassword }
    }))
    const { raw } = await createApiToken({ ...ctx, actor: { id: admin.id, role: 'admin', name: admin.name } }, { name: 'Site build', scope: 'build' })
    // For trying a site image against this throwaway instance by hand (e2e/.data is never committed).
    writeFileSync(SITE_TOKEN_FILE, raw)
    return raw
  } finally {
    await db.$client.end()
  }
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
  if (!existsSync(serverEntry)) throw new Error('The API is not built: run `pnpm --filter @shadestack/admin build && pnpm --filter @shadestack/api build` first')
  if (!existsSync(join(siteDir, 'astro.config.mjs'))) throw new Error(`SHADE's site is not at ${siteDir}: run the site tests in the SHADE workspace (its site/ folder), or set SHADE_SITE_DIR`)
  const databaseUrl = await prepareDatabase(testServer())
  rmSync(uploads, { recursive: true, force: true })
  const { plugins, trustedKey } = await packE2ePlugins([`${root}shade/kernel/plugins/fixtures/test-consent`])
  const token = await seed(databaseUrl, plugins)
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
    PUBLIC_URL: apiUrl,
    DATABASE_URL: databaseUrl,
    REDIS_URL: testRedis(),
    // Its own keys on the test Redis, apart from the browser tests' servers (decision 0002 point 3).
    REDIS_PREFIX: 'shade-site-e2e:',
    APP_SECRET: appSecret,
    STORAGE_DRIVER: 'local',
    STORAGE_LOCAL_ROOT: uploads,
    MIGRATE_ON_START: 'true',
    // The packages' signatures (the dev-probe fixture's, and the ones packed for this run), and where they unpack.
    SHADE_TRUSTED_PLUGIN_KEYS: [PACKAGE_TEST_KEY, trustedKey].filter(Boolean).join(','),
    PLUGIN_PACKAGES_DIR: `${root}e2e/.data/site-plugin-packages`,
    MOLLIE_API_URL: `http://localhost:${molliePort}/v2`
  }
  startApi()
  await waitFor(`${apiUrl}/health`)
  // The installed plugins' tables exist once the API has loaded them: their blocks, data sources and collections join
  // this process's content model (loading them registers it, with the built-in collections), and their content goes
  // in now. Their actions are registered once, so the seed's own go first.
  resetPermissions()
  await registerE2ePlugins(plugins)
  const db = createDb(databaseUrl, { max: 1 })
  try {
    await seedE2ePluginSites(seedContext(db), plugins)
    // The site's addresses as publishing in the admin leaves them (plugins may count only these): the seeds publish
    // through the collection services in this process, where no plugin hears it.
    await followPublicPaths(seedContext(db))
  } finally {
    await db.$client.end()
  }

  const siteEnv = { ...process.env, SHADE_API_URL: apiUrl, SHADE_API_TOKEN: token, SHADE_MEDIA_BASE_URL: `${apiUrl}/uploads` }
  const build = spawnSync('pnpm', ['run', 'build'], { cwd: siteDir, stdio: 'inherit', env: siteEnv, shell: true })
  if (build.status !== 0) throw new Error('The site build failed')
  // The Docker images of the site, for caddy.spec.ts (CI; locally with SITE_IMAGES=1).
  if (process.env.SITE_IMAGES === '1') {
    await startSiteImages({ siteDir, startApi, token, waitFor })
  }

  const preview = spawn('pnpm', ['exec', 'astro', 'preview', '--port', sitePort, '--host', '127.0.0.1'], { cwd: siteDir, stdio: 'inherit', env: siteEnv, shell: true })
  children.push(preview)
  preview.on('exit', code => process.exit(code ?? 0))
}

main().catch((error: unknown) => {
  console.error(error)
  stop()
  process.exit(1)
})

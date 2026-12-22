/**
 * Starts the API for the browser tests, serving the admin's built files as in production (decision 0003): a fresh
 * database with migrations and one admin, empty uploads, the built admin (`pnpm --filter @shadestack/dash build`) and
 * the built API (`pnpm --filter @shadestack/api build`). Started by Playwright's `webServer` (playwright.config.ts),
 * which passes the test admin's credentials in E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD.
 *
 * The database is `<E2E_DATABASE_URL's database>_e2e` on the same server, replaced on every run by a copy of the slot's
 * migrated template (kernel/db/testing.ts, shared with the unit tests): only the first server after a change of the
 * migrations migrates. The seed below is made per server: it holds this run's admin password and module signing key.
 */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createTeamMember, log, registerServicePortsFor, trace, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/core/services'
import { createDb } from '@shadestack/core/db'
import { asTestRole, copyOfTemplate } from '@shadestack/core/db/testing'
import * as tables from '@shadestack/core/testing'
import { fromTransport, type ModulePackageTransport } from '../shade/module-sdk/tools/package.ts'
import { startFakeHost } from './fake-host.ts'
import { PACKAGE_TEST_KEY, RELEASE_TEST_PUBLIC_KEY, REQUIRES_TEST_KEY, UPLOAD_TEST_KEY } from './fixtures/trusted-keys.ts'
import { e2eModuleFolders, installE2eModules, packE2eModules, type E2eModule } from './modules.ts'
import { ensureTestDatabase, testDatabaseUrl } from '../scripts/test-database.mjs'
import { ensureTestRedis, testRedisUrl } from '../scripts/test-redis.mjs'
import { testSlot } from '../scripts/test-slot.mjs'
import { e2eDatabaseName, e2ePort, e2eRedisPrefix } from './servers.ts'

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
const serverEntry = `${root}apps/api/dist/server.mjs`
/** This server's place among the run's (servers.ts): its database, folders and port follow from it. */
const index = Number(process.env.E2E_SERVER ?? 0)
const uploads = `${root}e2e/.data/uploads${index ? `-${index}` : ''}`

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

/** This server's database, a fresh copy of the migrated template. */
async function prepareDatabase(serverUrl: string): Promise<string> {
  return copyOfTemplate(serverUrl, e2eDatabaseName(new URL(serverUrl).pathname.slice(1), index), testSlot())
}

async function seed(databaseUrl: string, modules: readonly E2eModule[]): Promise<void> {
  const db = createDb(databaseUrl, { max: 1 })
  const unavailable = (): never => {
    throw new Error('Not available while seeding')
  }
  // RS10f: the service ports are registered with the kernel for the context, not fields of it; unavailable here.
  const ctx: ServiceContext = registerServicePortsFor({
    db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'E2E' },
    via: 'cli',
    log,
    trace
  }, {
    get files() { return unavailable() },
    get rebuild() { return unavailable() }
  })
  try {
    /** Inserts a transport-format package: its files in module_package_files, then the manifest in module_packages. */
    const insertPackage = async (fixture: string, name: string, version: string, signedBy: string, manifestOverride?: Record<string, unknown>) => {
      const transport = JSON.parse(readFileSync(`${root}e2e/fixtures/${fixture}`, 'utf8')) as ModulePackageTransport
      const { manifest, files } = fromTransport(transport)
      for (const ref of manifest.files) {
        const content = files.get(ref.path)!
        await db.insert(tables.modulePackageFiles).values({ hash: ref.hash, content, size: content.length }).onConflictDoNothing()
      }
      await db.insert(tables.modulePackages).values({
        name,
        version,
        package: { ...manifest, ...manifestOverride } as unknown as Record<string, unknown>,
        signedBy
      })
    }
    // A trusted module's server package (decision 0011), switched on: the API loads it at start, from the
    // production build, so its route proves a package runs on the API's own SDK there. The UI test updates it.
    await insertPackage('dev-probe-0.0.1.shade-module.json', 'dev-probe', '0.0.1', 'shade-tests-packages')
    await db.insert(tables.modules).values({ name: 'dev-probe', enabled: true, settings: {} })
    // And one changed after it was signed (renamed): the API leaves it out at start, and the Modules screen says why.
    await insertPackage('dev-probe-0.0.1.shade-module.json', 'tampered-probe', '0.0.1', 'shade-tests-packages', { name: 'tampered-probe' })
    // And one that builds on a module that is not installed (decision 0012): the API leaves it out at start too.
    await insertPackage('needs-probe-0.1.0.shade-module.json', 'needs-probe', '0.1.0', 'shade-tests-requires')
    // A module repository's browser tests: its own package (SHADE_E2E_MODULES, modules.ts). Core's own run instead
    // installs its entry-probe fixture, switched on: collections with a tree, a slug, a singleton and item pages for
    // the content screens; its account-probe fixture,
    // switched on: routes for accounts (decision 0009); slot-probe,
    // in every place of the admin (decision 0012), and process-probe, with processes on the worker (decision 0013
    // point 12), both switched off, as are test-consent (the privacy spec's consent receipts), webhook-probe
    // (incoming webhooks, decision 0002 point 9.9) and newsletter-probe (the Lists screen, decision 0013 point 24.8):
    // their specs switch them on,
    // so no other screen has them.
    await installE2eModules(db, modules, { enabled: name => !e2eModuleFolders().length && name !== 'slot-probe' && name !== 'process-probe' && name !== 'backfill-probe' && name !== 'test-consent' && name !== 'webhook-probe' && name !== 'newsletter-probe' })
    await createTeamMember(ctx, {
      email: required('E2E_ADMIN_EMAIL'),
      name: 'Test Admin',
      role: 'admin',
      password: required('E2E_ADMIN_PASSWORD')
    })
    // The record entity of core's tests (RS5e's browser spec drives the generated admin views on it): its table, as
    // shade/test/kernel/entities/records.test.ts makes it, with the owner policy a module's table gets, so the start's
    // row-security step leaves the entity's own handle (owner "test-entities") through; the API registers the entity
    // itself (SHADE_TEST_ENTITIES).
    await db.$client.unsafe(tables.CREATE_WIDGETS_TABLE)
    const scope = `(select current_setting('shade.owner', true) in ('test-entities') and current_setting('shade.tenant', true) = 'main')`
    for (const [verb, check] of [['select', `using (${scope})`], ['insert', `with check (${scope})`], ['update', `using (${scope}) with check (${scope})`], ['delete', `using (${scope})`]] as const) {
      await db.$client.unsafe(`create policy shade_${verb} on test_entity_widgets for ${verb} ${check}`)
    }
  } finally {
    await db.$client.end()
  }
}

async function main(): Promise<void> {
  if (!existsSync(serverEntry)) {
    throw new Error('The API is not built: run `node scripts/e2e-build.mjs` in SHADE first (pnpm test:e2e does)')
  }
  const databaseUrl = await prepareDatabase(
    testServer()
  )
  const { modules, trustedKey } = await packE2eModules(e2eModuleFolders().length ? [] : [`${root}shade/test/testing/fixtures/modules/entry-probe`, `${root}shade/test/testing/fixtures/modules/account-probe`, `${root}shade/test/testing/fixtures/modules/slot-probe`, `${root}shade/test/testing/fixtures/modules/process-probe`, `${root}shade/test/testing/fixtures/modules/backfill-probe`, `${root}shade/test/testing/fixtures/modules/webhook-probe`, `${root}shade/test/testing/fixtures/modules/event-probe`, `${root}shade/test/testing/fixtures/modules/newsletter-probe`, `${root}shade/test/testing/fixtures/modules/test-consent`])
  await seed(databaseUrl, modules)
  rmSync(uploads, { recursive: true, force: true })

  // The test release key, as the image carries its `release-keys.json` (decision 0019 point 6.1, batch RS6a): the
  // build copies the production (empty) one beside the bundle (`apps/api/scripts/build.mjs`); the browser tests'
  // API gets the test one, so a release-signed fixture installs as official. Never set from the environment.
  writeFileSync(`${root}apps/api/dist/release-keys.json`, `${JSON.stringify({ main: { id: 'main', publicKey: RELEASE_TEST_PUBLIC_KEY }, backup: null }, null, 2)}\n`)
  const port = process.env.E2E_SERVER_PORT ?? String(e2ePort(index))
  // A stand-in for shade-programs (decision 0006 point 2): the Programs screen starts and stops programs on it.
  const hostToken = randomBytes(32).toString('hex')
  const host = await startFakeHost(hostToken, `http://localhost:${port}`)
  const api = spawn(process.execPath, [serverEntry], {
    cwd: `${root}apps/api`,
    stdio: 'inherit',
    env: {
      ...process.env,
      SHADE_API_ROLE: 'all',
      // The record entity of core's tests, for the generated admin views' spec (entity-views.spec.ts).
      SHADE_TEST_ENTITIES: 'true',
      // Core's queues retry after 200 ms, 400 ms… instead of a minute, so a form delivery runs out of tries at once.
      QUEUE_RETRY_WAIT_MS: '200',
      HOST: '127.0.0.1',
      PORT: port,
      MIGRATIONS_DIR: `${root}shade/kernel/db/migrations`,
      DASH_DIST: `${root}apps/dash/.output/public`,
      SHADE_API_URL: `http://localhost:${port}`,
      // The server whose admin has an address of its own (servers.ts, admin-address.spec.ts).
      SHADE_DASH_URL: process.env.E2E_ADMIN_ADDRESS ? `http://admin.localhost:${port}` : '',
      // As SHADE runs (decision 0007 point 9): the running role, which owns nothing; the owner migrates the modules; the backup role reads for backups.
      DATABASE_URL: asTestRole(databaseUrl, 'app'),
      DATABASE_OWNER_URL: databaseUrl,
      DATABASE_BACKUP_URL: asTestRole(databaseUrl, 'backup'),
      REDIS_URL: testRedis(),
      // The run's servers share the test Redis: each keeps its own keys, for this run only (servers.ts).
      REDIS_PREFIX: e2eRedisPrefix(index),
      APP_SECRET: randomBytes(48).toString('base64'),
      STORAGE_DRIVER: 'local',
      STORAGE_LOCAL_ROOT: uploads,
      // Core's migrations are in the template the database was copied from; this applies the modules' own on start.
      MIGRATE_ON_START: 'true',
      // The public keys the e2e fixtures are signed with (fixtures/trusted-keys.ts).
      SHADE_TRUSTED_MODULE_KEYS: [UPLOAD_TEST_KEY, PACKAGE_TEST_KEY, REQUIRES_TEST_KEY, trustedKey].filter(Boolean).join(','),
      // The approval flow is on (decision 0011 point 6): modules-approvals.spec.ts approves a package nobody signed.
      SHADE_PACKAGE_APPROVAL: 'true',
      // Packages unpack here, outside the source tree.
      MODULE_PACKAGES_DIR: `${root}e2e/.data/module-packages${index ? `-${index}` : ''}`,
      SHADE_PROGRAMS_URL: host.url,
      SHADE_PROGRAMS_TOKEN: hostToken,
      // Two usage limits (decision 0004 point 15), far above what the run uses: usage.spec.ts shows them on the Usage card.
      SHADE_LIMIT_TEAM_MEMBERS: '1000',
      SHADE_LIMIT_STORAGE_MB: '10240'
    }
  })
  const stop = () => {
    api.kill('SIGTERM')
    host.server.close()
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
  api.on('exit', code => process.exit(code ?? 0))
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})

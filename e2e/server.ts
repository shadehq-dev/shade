/**
 * Starts the API for the browser tests, serving the admin's built files as in production (decision 0033): a fresh
 * database with migrations and one admin, empty uploads, the built admin (`pnpm --filter @shadecms/admin build`) and
 * the built API (`pnpm --filter @shadecms/api build`). Started by Playwright's `webServer` (playwright.config.ts),
 * which passes the test admin's credentials in E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD.
 *
 * The database is `<E2E_DATABASE_URL's database>_e2e` on the same server, dropped and recreated on every run.
 */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createUser, noopHooks, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadecms/shade/core'
import { createDb, runMigrations } from '@shadecms/shade/db'

const root = fileURLToPath(new URL('..', import.meta.url))
const serverEntry = `${root}apps/api/dist/server.mjs`
const uploads = `${root}e2e/.data/uploads`

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

async function prepareDatabase(serverUrl: string): Promise<string> {
  const url = new URL(serverUrl)
  const name = `${url.pathname.slice(1) || 'shade'}_e2e`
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

async function seed(databaseUrl: string): Promise<void> {
  const db = createDb(databaseUrl, { max: 1 })
  const unavailable = (): never => {
    throw new Error('Not available while seeding')
  }
  const ctx: ServiceContext = {
    db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'E2E' },
    via: 'cli',
    get storage() {
      return unavailable()
    },
    get deploy() {
      return unavailable()
    },
    hooks: noopHooks
  }
  try {
    await runMigrations(db, `${root}shade/platform/db/migrations`)
    await createUser(ctx, {
      email: required('E2E_ADMIN_EMAIL'),
      name: 'Test Admin',
      role: 'admin',
      password: required('E2E_ADMIN_PASSWORD')
    })
  } finally {
    await db.$client.end()
  }
}

async function main(): Promise<void> {
  if (!existsSync(serverEntry)) {
    throw new Error('The API is not built: run `pnpm --filter @shadecms/admin build && pnpm --filter @shadecms/api build` first (pnpm test:e2e does)')
  }
  const databaseUrl = await prepareDatabase(
    process.env.E2E_DATABASE_URL ?? process.env.SHADE_TEST_DATABASE_URL ?? 'postgres://shade:shade@localhost:5432/shade'
  )
  await seed(databaseUrl)
  rmSync(uploads, { recursive: true, force: true })

  const port = required('E2E_PORT')
  const api = spawn(process.execPath, [serverEntry], {
    cwd: `${root}apps/api`,
    stdio: 'inherit',
    env: {
      ...process.env,
      SHADE_API_ROLE: 'all',
      HOST: '127.0.0.1',
      PORT: port,
      MIGRATIONS_DIR: `${root}shade/platform/db/migrations`,
      ADMIN_DIST: `${root}apps/admin/.output/public`,
      PUBLIC_URL: `http://localhost:${port}`,
      DATABASE_URL: databaseUrl,
      APP_SECRET: randomBytes(48).toString('base64'),
      STORAGE_DRIVER: 'local',
      STORAGE_LOCAL_ROOT: uploads,
      // Core migrations already ran in seed(); this applies the plugins' own migrations on start.
      MIGRATE_ON_START: 'true',
      PLUGINS_DIR: `${root}shade/plugins`,
      // The public key `e2e/fixtures/greeter-signed.shade-plugin.json` is signed with (decision 0040). Its private key
      // is not kept: to re-sign, make a new pair (`pnpm --filter @shadecms/api plugin:keys shade-tests`) and put its
      // public key here.
      SHADE_TRUSTED_PLUGIN_KEYS: 'shade-tests=ewK7EicMmCHhfa/PIZ80zEKB9/sxDEp3kjr7c3pgrbo=',
      LOG_LEVEL: 'warn'
    }
  })
  const stop = () => api.kill('SIGTERM')
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
  api.on('exit', code => process.exit(code ?? 0))
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})

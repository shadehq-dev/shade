import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq, sql } from 'drizzle-orm'
import { builtinCollections } from '@shadestack/core/collections'
import { registerCollectionActions, registerCollections } from '@shadestack/core/testing'
import { assertRunningRole, createDb, defaultPrivilegesSql, runMigrations, type Database } from '@shadestack/core/db'
import { TEST_DATABASE_URL } from '@shadestack/core/db/testing'
import { createApiToken, createLocalFiles, createTeamMember, createVault, log, registerServicePortsFor, openSealed, runBackup, SYSTEM_ACTOR_ID, trace, updateEmailSettings, uploadMedia, type ServiceContext } from '@shadestack/core/services'
import * as tables from '@shadestack/core/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { appliedMigrations, backupOptionsFor, extractMediaInto, pgDumpArgs, pgEnvironment, pgRestoreArgs, pipeInto, restoreDatabaseInto, streamOf } from '../../src/bootstrap/backups.ts'
import { loadConfig } from '../../src/config.ts'
import { maintenanceAfterRestore, runRestore } from '../../src/console/restore.ts'
import { testApp } from '../testing/app.ts'
import { chooseTools, clientMajor, serverMajor } from '../testing/pg-tools.ts'
import { signInTeam, TEST_PASSWORD } from '../testing/auth.ts'
import { JSON_HEADERS as json } from '../testing/http.ts'
import { memoryRedis } from '../testing/redis.ts'
import { fakeTarget, MIGRATIONS_DIR } from '../../../../shade/test/testing/backups.ts'

/*
 * The restore drill (decision 0007 points 9.6 and 9.7) with the real tools: a seeded instance on a database of its own,
 * with the three roles the deployment template makes (point 9: the owner, the running role and the backup role, none a
 * superuser), migrated by the owner, backed up by `runBackup` with `pg_dump` as the backup role and the media volume's
 * tar, restored by the restore command as the owner with `pg_restore` and `tar -x` into a new, empty database and a new
 * media folder, and the API started as the running role on what came back: an admin signs in, the restored instance is
 * closed until they open it, the upload is served, the stored secret and the read token are there.
 *
 * `pg_dump` and `pg_restore` are the ones on the path when their major version is at least the server's, or else those in
 * the test Postgres container (`docker exec`), the same version as the server. Without either the drill is skipped.
 */

const CONTAINER = 'shade-postgres-test-1'
type PgCommand = (program: 'pg_dump' | 'pg_restore', args: string[], env: NodeJS.ProcessEnv) => [string, string[], NodeJS.ProcessEnv]

/**
 * How to run Postgres' tools here: from the path when their major version is at least the server's (`pg_dump` refuses a
 * newer server), else in the test container, whose tools are the server's own; null when neither fits.
 */
async function pgTools(): Promise<{ local: boolean, command: PgCommand } | null> {
  if (!TEST_DATABASE_URL) return null
  const probe = createDb(TEST_DATABASE_URL, { max: 1 })
  let server: number
  try {
    const [row] = await probe.execute<{ server_version_num: string }>(sql`show server_version_num`)
    server = serverMajor(row!.server_version_num)
  } catch {
    return null
  } finally {
    await probe.$client.end()
  }
  const versionOf = (command: string, args: string[]) => {
    const run = spawnSync(command, args, { encoding: 'utf8' })
    return run.status === 0 ? clientMajor(run.stdout) : null
  }
  const local = versionOf('pg_dump', ['--version'])
  const url = new URL(TEST_DATABASE_URL)
  const inContainer = ['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '5433'
  const container = inContainer ? versionOf('docker', ['exec', CONTAINER, 'pg_dump', '--version']) : null
  const choice = chooseTools({ local, container, server })
  if (choice === 'local') return { local: true, command: (program, args, env) => [program, args, env] }
  if (choice === null) return null
  // Inside the container over its socket: the role, its password and the database go in as the environment.
  return {
    local: false,
    command: (program, args, env) => ['docker', [
      'exec', ...(program === 'pg_restore' ? ['-i'] : []),
      ...(['PGUSER', 'PGPASSWORD', 'PGDATABASE'] as const).flatMap(name => env[name] ? ['-e', `${name}=${env[name]}`] : []),
      CONTAINER, program, ...args
    ], { PATH: process.env.PATH ?? '' }]
  }
}

const pg = await pgTools()
// Skippable on a developer machine, but never quietly: the skip says why, and where SHADE_TEST_REQUIRE_PG_TOOLS is set (CI's
// jobs with the test container) a missing tool fails the run.
const MISSING = 'needs a test database with pg_dump on the path (as new as the server), or the test container on port 5433'
if (!pg) console.warn(`[restore drill] skipped: ${MISSING}`)
it.runIf(!pg && !!process.env.SHADE_TEST_REQUIRE_PG_TOOLS)('the restore drill has what it needs where it is required', () => {
  throw new Error(`The restore drill cannot run: ${MISSING}`)
})
const ADMIN = 'https://admin.example.test'
const APP_SECRET = 'x'.repeat(32)
const EMAIL = 'anna@example.test'

describe.skipIf(!pg)(`the restore drill: pg_dump, pg_restore and the media tar into a new database${pg ? '' : ` (skipped: ${MISSING})`}`, () => {
  const tag = randomBytes(4).toString('hex')
  // Named as the test databases are, so a run cut off leaves nothing a later cleanup does not recognise.
  const roles = { owner: `shade_test_${tag}_owner`, app: `shade_test_${tag}_app`, backup: `shade_test_${tag}_backup` }
  const password = randomBytes(12).toString('hex')
  const from = `shade_test_${tag}_from`
  const to = `shade_test_${tag}_to`
  const key = randomBytes(32)
  let server: Database
  /** The source database as its owner and as the running role, and the restored one likewise. */
  let source: Database
  let sourceApp: Database
  let restored: Database
  let restoredApp: Database
  let folders: { from: string, to: string }

  const urlOf = (database: string, role: keyof typeof roles | 'server' = 'owner') => {
    const url = new URL(TEST_DATABASE_URL!)
    if (role !== 'server') {
      url.username = roles[role]
      url.password = password
    }
    url.pathname = `/${database}`
    return url.toString()
  }
  const configFor = (database: string, media: string) => loadConfig({
    DATABASE_URL: urlOf(database, 'app'),
    DATABASE_OWNER_URL: urlOf(database, 'owner'),
    DATABASE_BACKUP_URL: urlOf(database, 'backup'),
    APP_SECRET,
    REDIS_URL: 'redis://:test@127.0.0.1:1',
    SHADE_API_URL: ADMIN,
    STORAGE_DRIVER: 'local',
    STORAGE_LOCAL_ROOT: media,
    MIGRATIONS_DIR,
    SHADE_BACKUP_URL: 's3://drill-backups',
    SHADE_BACKUP_KEY: key.toString('base64'),
    SHADE_BACKUP_S3_ACCESS_KEY_ID: 'drill',
    SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'drill'
  })

  beforeAll(async () => {
    server = createDb(TEST_DATABASE_URL!, { max: 1 })
    // As the deployment template's init script (databaseRolesSql): the owner of the databases, the running role and the
    // backup role, and the owner's default privileges in each database.
    await server.execute(sql.raw(`CREATE ROLE ${roles.owner} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${password}'`))
    await server.execute(sql.raw(`CREATE ROLE ${roles.app} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${password}'`))
    await server.execute(sql.raw(`CREATE ROLE ${roles.backup} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS PASSWORD '${password}'`))
    await server.execute(sql.raw(`ALTER ROLE ${roles.backup} SET default_transaction_read_only = on`))
    for (const database of [from, to]) {
      await server.execute(sql.raw(`CREATE DATABASE ${database} OWNER ${roles.owner}`))
      const inside = createDb(urlOf(database, 'server'), { max: 1 })
      try {
        await inside.execute(sql.raw(defaultPrivilegesSql(roles)))
      } finally {
        await inside.$client.end()
      }
    }
    source = createDb(urlOf(from), { max: 4 })
    sourceApp = createDb(urlOf(from, 'app'), { max: 4 })
    restored = createDb(urlOf(to), { max: 4 })
    restoredApp = createDb(urlOf(to, 'app'), { max: 4 })
    folders = { from: await mkdtemp(join(tmpdir(), 'shade-drill-from-')), to: await mkdtemp(join(tmpdir(), 'shade-drill-to-')) }
  }, 60_000)
  afterAll(async () => {
    for (const db of [source, sourceApp, restored, restoredApp]) await db?.$client.end()
    if (server) {
      for (const name of [from, to]) await server.execute(sql.raw(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`))
      for (const role of Object.values(roles)) await server.execute(sql.raw(`DROP ROLE IF EXISTS ${role}`))
      await server.$client.end()
    }
    for (const folder of Object.values(folders ?? {})) await rm(folder, { recursive: true, force: true })
  })

  it('backs up a seeded instance, restores it into a new database and folder, and the API serves what came back', async () => {
    // The instance: migrated by its owner, as the admin container does on its first start; run as the running role.
    await runMigrations(source, MIGRATIONS_DIR)
    await assertRunningRole(sourceApp)
    registerCollections(builtinCollections)
    registerCollectionActions(builtinCollections)
    const vault = createVault(APP_SECRET, 'shade:plugin-settings')
    const system: ServiceContext = registerServicePortsFor({
      db: sourceApp,
      actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Drill' },
      via: 'cli',
      log,
      trace,
      vault
    }, {
      files: createLocalFiles({ root: folders.from, publicBaseUrl: `${ADMIN}/uploads` }),
      rebuild: { request: () => {}, flush: async () => {} }
    })
    const anna = await createTeamMember(system, { email: EMAIL, name: 'Anna Admin', role: 'admin', password: TEST_PASSWORD })
    const image = await uploadMedia(system, { filename: 'sky.png', data: new Uint8Array(await readFile(new URL('../../../../e2e/fixtures/sky.png', import.meta.url))) })
    await sourceApp.insert(tables.moduleFileData).values({ module: 'shop', key: 'invoice-1.pdf', contentType: 'application/pdf', size: 3, body: new Uint8Array([1, 2, 3]) })
    // A stored secret, sealed with APP_SECRET, and a read token: both must work again with the same APP_SECRET.
    await updateEmailSettings(system, { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.mail.invalid', port: 587, secure: false, username: 'site' }, smtpPassword: 'smtp-wachtwoord' })
    const { raw: token } = await createApiToken({ ...system, actor: { id: anna.id, role: 'admin', name: anna.name } }, { name: 'Site build', kind: 'build' })

    // The backup, as the worker takes it: the real dump and tar as the backup role, into a bucket in memory.
    const fromConfig = configFor(from, folders.from)
    const options = backupOptionsFor(fromConfig, fromConfig.DATABASE_BACKUP_URL)!
    const bucket = fakeTarget()
    const reader = createDb(fromConfig.DATABASE_BACKUP_URL, { max: 2 })
    const manifest = await runBackup(system, {
      ...options,
      db: sourceApp,
      reader,
      target: bucket.target,
      ...(pg!.local ? {} : { dump: (snapshot: string) => streamOf(...pg!.command('pg_dump', pgDumpArgs(snapshot), pgEnvironment(fromConfig.DATABASE_BACKUP_URL))) })
    }).finally(() => reader.$client.end())
    expect(manifest.parts.map(part => part.name)).toEqual(['database', 'media'])
    expect(manifest.tables).toMatchObject({ team_members: 1, module_files: 1, media: 1 })

    // The restore, as an operator runs the command in the admin container: as the owner, into the new, empty database and
    // an empty media folder.
    const toConfig = configFor(to, folders.to)
    const out: string[] = []
    const code = await runRestore(['restore', manifest.id], {
      config: toConfig,
      source: { target: bucket.target, key },
      fromFile: async () => {
        throw new Error('not used')
      },
      open: () => restored,
      migrations: tx => appliedMigrations(tx, MIGRATIONS_DIR),
      close: async () => {},
      restoreDatabase: pg!.local ? restoreDatabaseInto(toConfig, toConfig.DATABASE_OWNER_URL) : stream => pipeInto(...pg!.command('pg_restore', pgRestoreArgs(to), pgEnvironment(toConfig.DATABASE_OWNER_URL)), stream),
      extractMedia: extractMediaInto(toConfig),
      mediaBucket: null,
      secrets: { backupKey: '', appSecret: '' },
      workerRunning: async () => false,
      switchMaintenanceOn: maintenanceAfterRestore,
      clearCaches: async () => true,
      ask: async () => '',
      out: line => void out.push(line)
    })
    expect(out.join('\n'), out.join('\n')).toContain(`Restored ${manifest.id}: ${Object.keys(manifest.tables).length} tables, the migrations and the sample of private files match the backup.`)
    expect(code).toBe(0)

    // The API on the restored database and media folder, as after `docker compose up` with the same APP_SECRET: as the
    // running role, which owns nothing of what came back and may still read and write it.
    await assertRunningRole(restoredApp)
    let address = 0
    const api = testApp(restoredApp, { env: { SHADE_API_URL: ADMIN, STORAGE_DRIVER: 'local', STORAGE_LOCAL_ROOT: folders.to }, redis: memoryRedis(), plugins: 'none', frontendOrigins: [], adminFrames: [], teamAuth: ADMIN })
    const request = (path: string, init: { method?: string, headers?: Record<string, string>, body?: string } = {}) =>
      api.request(path, { ...init, headers: { 'origin': ADMIN, 'x-forwarded-for': `2001:db8:${(++address).toString(16)}::1`, ...init.headers } })
    const cookie = await signInTeam(request, EMAIL)
    // The instance starts closed; the admin opens it.
    expect(await (await request('/api/maintenance', { headers: { cookie } })).json()).toMatchObject({ on: true })
    expect((await request('/api/maintenance', { method: 'PUT', headers: { ...json, cookie }, body: JSON.stringify({ on: false }) })).status).toBe(200)

    const upload = await request(new URL(image.url).pathname)
    expect(upload.status).toBe(200)
    // The bytes the instance stored (an upload is stored as processed, not as sent).
    const stored = await readFile(join(folders.from, decodeURIComponent(new URL(image.url).pathname.replace(/^\/uploads\//, ''))))
    expect(Buffer.from(await upload.arrayBuffer()).equals(stored)).toBe(true)
    const site = await request('/api/v1/content/site', { headers: { authorization: `Bearer ${token}` } })
    expect(site.status).toBe(200)

    // The stored secret opens with the same APP_SECRET, and with another one only reads as not set.
    const [email] = await restoredApp.select().from(tables.providerSettings).where(eq(tables.providerSettings.name, 'email'))
    expect(openSealed(vault, email!.secrets.smtpPassword)).toBe('smtp-wachtwoord')
    expect(openSealed(createVault('y'.repeat(32), 'shade:plugin-settings'), email!.secrets.smtpPassword)).toBeNull()
    // What comes back is the owner's: it can change it, as the next migrations will.
    const [owner] = await restored.execute<{ owner: string }>(sql`select tableowner as owner from pg_tables where tablename = 'team_members'`)
    expect(owner!.owner).toBe(roles.owner)
  }, 180_000)
})

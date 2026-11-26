/**
 * Checks what an instance needs to run and prints one report (decision 0007 point 13): the environment, the passwords
 * in its connection URLs, Redis, the stored sealed values against APP_SECRET and APP_SECRET_PREVIOUS, the backup key,
 * core's migrations the database lacks and the last upgrade it recorded. It reads only: nothing is written, sealed
 * again, migrated or stored.
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/doctor.mjs`), with the API's
 * own environment, in each container whose environment you want checked:
 *   node console/doctor.mjs [--json] [--proxy <host:port>] [--host-clock synced|unsynced|unknown]
 *
 * `--proxy` adds the proxy's checks (deploy/proxy-checks.ts): certificates, each domain and /health through it, its API
 * out of reach. `--host-clock` reports the server's clock as the host found it. `shade doctor` passes both.
 *
 * One line per check: `ok`, `warning` or `failed`, with the reason. `--json` prints `{ ok, checks: [{ name, status,
 * message }] }` instead (Shade Desk). No secret is printed, not even in part.
 *
 * Exit code: 0 no check failed (warnings allowed), 1 a check failed or the usage was wrong.
 */
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { ne } from 'drizzle-orm'
import { createDb, type Database } from '@shadestack/core/db'
import { createVault, openSealed, parseBackupKey } from '@shadestack/core/services'
import { plugins, providerSettings, webhookEndpoints } from '@shadestack/core/tables'
import { listUpgrades, pendingMigrations } from '@shadestack/core/upgrades'
import { ENV_NAMES, readAppSecret, readAppSecretPrevious, readBackupKey, readConfig, readRedisUrl, readReleasePaths } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'
import { checkDatabase, checkRedis } from '../bootstrap/start.ts'
import { createRedisPorts } from '../redis/driver.ts'
import { clockCheck, networkProbes, parseProxy, proxyChecks, type ProxyProbes } from '../deploy/proxy-checks.ts'

const USAGE = 'usage: doctor [--json] [--proxy <host:port>] [--host-clock synced|unsynced|unknown]'

/** How long Redis has to answer. */
const REDIS_TIMEOUT_MS = 3000
/** How many rows of each store of sealed values are tried. */
export const SEALED_SAMPLE_ROWS = 20
/** The vault's purpose, as the API's (bootstrap/runtime.ts). */
const VAULT_PURPOSE = 'shade:plugin-settings'

export type DoctorStatus = 'ok' | 'warning' | 'failed'

export interface DoctorCheck {
  name: string
  status: DoctorStatus
  message: string
}

export interface DoctorDeps {
  env: NodeJS.ProcessEnv
  /** Pings Redis at `url`; throws with why, never with the password. */
  pingRedis: (url: string) => Promise<void>
  /** A bounded sample of the stored sealed values, from the database at `url`; throws with why, never with the password. */
  sampleSealed: (url: string) => Promise<string[]>
  /** Core's pending migrations and the last upgrade, from the database at `url`; throws with why, never with the password. */
  databaseState: (url: string) => Promise<DatabaseState>
  /** What the proxy's checks reach it with (`--proxy`). */
  proxyProbes?: ProxyProbes
  out: (line: string) => void
}

/** What the database says of its upgrades: core's migrations it lacks (by tag) and its newest `upgrade_history` row. */
export interface DatabaseState {
  pendingCore: string[]
  lastUpgrade: { shadeTo: string, ranAt: Date, ranBy: string } | null
}

const check = (name: string, status: DoctorStatus, message: string): DoctorCheck => ({ name, status, message })

/** The environment, through the same parse the API starts with. */
export function envCheck(env: NodeJS.ProcessEnv): DoctorCheck {
  const read = readConfig(env)
  if ('problems' in read) return check('env', 'failed', `The API refuses to start with this environment: ${read.problems.join('; ')}`)
  return check('env', 'ok', 'The environment is valid: the API starts with it.')
}

/** A password a URL holds as it is: unreserved characters and sub-delimiters, or percent-encoded (valid UTF-8). */
const URL_SAFE = /^(?:[A-Za-z0-9\-._~!$&'()*+,;=]|%[0-9A-Fa-f]{2})*$/

/**
 * The password in a connection URL, as written, or null without one: what lies between the first `:` after `://` and
 * the last `@`, so a password with an unencoded `@`, `/` or `#` is still found whole.
 */
function passwordOf(value: string): string | null {
  const start = value.indexOf('://')
  if (start < 0) return null
  const rest = value.slice(start + 3)
  const at = rest.lastIndexOf('@')
  if (at < 0) return null
  const userinfo = rest.slice(0, at)
  const colon = userinfo.indexOf(':')
  return colon < 0 ? null : userinfo.slice(colon + 1)
}

function urlSafe(password: string): boolean {
  if (!URL_SAFE.test(password)) return false
  try {
    decodeURIComponent(password)
    return true
  } catch {
    return false
  }
}

/** The connection URLs the API reads (`*_URL`) that hold a password, by name. */
function urlsWithPasswords(env: NodeJS.ProcessEnv): [string, string][] {
  return ENV_NAMES.filter(name => name.endsWith('_URL')).flatMap((name) => {
    const password = passwordOf(env[name] ?? '')
    return password ? [[name, password] as [string, string]] : []
  })
}

/** The passwords inside the connection URLs are URL-safe or percent-encoded; names the variable, never the value. */
export function urlPasswordsCheck(env: NodeJS.ProcessEnv): DoctorCheck {
  const urls = urlsWithPasswords(env)
  const wrong = urls.filter(([, password]) => !urlSafe(password)).map(([name]) => name)
  if (wrong.length) {
    return check('url-passwords', 'failed', `${wrong.join(', ')}: the password has characters a URL cannot hold as they are (such as @ : / ? # % or a space). `
      + 'Percent-encode it in the URL (@ is %40, : is %3A, / is %2F, # is %23, % is %25), or use a password of letters and digits.')
  }
  if (!urls.length) return check('url-passwords', 'ok', 'No connection URL holds a password.')
  return check('url-passwords', 'ok', `The passwords in ${urls.map(([name]) => name).join(', ')} are URL-safe.`)
}

/** Redis answers a ping within a few seconds. */
export async function redisCheck(env: NodeJS.ProcessEnv, ping: DoctorDeps['pingRedis']): Promise<DoctorCheck> {
  const url = readRedisUrl(env)
  if (!url) return check('redis', 'failed', 'Not tried: REDIS_URL is missing or not valid (see the env check).')
  try {
    await ping(url)
    return check('redis', 'ok', 'Redis answered.')
  } catch (error) {
    return check('redis', 'failed', error instanceof Error ? error.message : String(error))
  }
}

/**
 * APP_SECRET, and APP_SECRET_PREVIOUS when set, open a sample of the stored sealed values: each is tried with
 * APP_SECRET alone, then with the previous ones too, as the API opens them. Read only.
 */
export async function sealedValuesCheck(env: NodeJS.ProcessEnv, sample: () => Promise<string[]>): Promise<DoctorCheck> {
  const secret = readAppSecret(env)
  if (!secret) return check('sealed-values', 'failed', 'Not tried: APP_SECRET is missing or shorter than 32 characters (see the env check).')
  const previous = readAppSecretPrevious(env)
  if (!previous) return check('sealed-values', 'failed', 'Not tried: APP_SECRET_PREVIOUS is not valid (see the env check).')
  let values: string[]
  try {
    values = await sample()
  } catch (error) {
    return check('sealed-values', 'failed', error instanceof Error ? error.message : String(error))
  }
  if (!values.length) return check('sealed-values', 'ok', 'No sealed values are stored yet: nothing to open.')
  const current = createVault(secret, VAULT_PURPOSE)
  const all = createVault(secret, VAULT_PURPOSE, previous)
  let byCurrent = 0
  let byPrevious = 0
  for (const value of values) {
    if (openSealed(current, value) !== null) byCurrent++
    else if (openSealed(all, value) !== null) byPrevious++
  }
  const tried = values.length
  const neither = tried - byCurrent - byPrevious
  if (neither) {
    return check('sealed-values', 'failed', `${neither} of ${tried} sealed values tried open with neither APP_SECRET nor APP_SECRET_PREVIOUS. `
      + 'Set the APP_SECRET they were sealed with (in APP_SECRET_PREVIOUS while it is replaced); without it those secrets have to be entered again.')
  }
  if (byPrevious) {
    return check('sealed-values', 'ok', `Opened ${tried} of ${tried} sealed values tried: ${byCurrent} with APP_SECRET, ${byPrevious} with APP_SECRET_PREVIOUS. Run rotate-secrets to seal them all with APP_SECRET.`)
  }
  return check('sealed-values', 'ok', `APP_SECRET opened ${byCurrent} of ${tried} sealed values tried.`)
}

/** The backup key is there and usable when backups are on (SHADE_BACKUP_URL); a warning while they are off. */
export function backupKeyCheck(env: NodeJS.ProcessEnv): DoctorCheck {
  if (!env.SHADE_BACKUP_URL?.trim()) return check('backup-key', 'warning', 'Backups are off: SHADE_BACKUP_URL is not set, so no backups are taken and none needs SHADE_BACKUP_KEY.')
  const key = readBackupKey(env)
  if (!key) return check('backup-key', 'failed', 'Backups are on but SHADE_BACKUP_KEY is not set: set it on the admin and worker containers (openssl rand -base64 32), and keep it apart from the bucket.')
  try {
    parseBackupKey(key)
  } catch {
    return check('backup-key', 'failed', 'SHADE_BACKUP_KEY is not 32 bytes in base64 (openssl rand -base64 32).')
  }
  return check('backup-key', 'ok', 'SHADE_BACKUP_KEY is set for the backups: give the admin and worker containers the same one.')
}

/** Core's migrations are all applied; failed with the pending ones and how to apply them. */
export function migrationsCheck(state: DatabaseState | Error): DoctorCheck {
  if (state instanceof Error) return check('migrations', 'failed', state.message)
  const pending = state.pendingCore
  if (!pending.length) return check('migrations', 'ok', 'Core\'s migrations are applied.')
  return check('migrations', 'failed', `${pending.length} of core's migrations ${pending.length === 1 ? 'is' : 'are'} pending (${pending.join(', ')}). `
    + 'Start the admin container with MIGRATE_ON_START, or run node console/migrate.mjs in it; the plugins\' migrations follow when SHADE starts.')
}

/** The last upgrade the database recorded, for information: when, to which version and by which container. */
export function lastUpgradeCheck(state: DatabaseState | Error): DoctorCheck {
  if (state instanceof Error) return check('last-upgrade', 'warning', 'Not read: the database could not be read (see the migrations check).')
  const last = state.lastUpgrade
  if (!last) return check('last-upgrade', 'ok', 'No upgrade recorded yet: the first start that migrates records one.')
  return check('last-upgrade', 'ok', `SHADE ${last.shadeTo}, recorded ${last.ranAt.toISOString()} by ${last.ranBy}.`)
}

/**
 * The values no message may show: every variable the API reads whose name says it is a secret, and the passwords in
 * the connection URLs, as written and decoded. A check's reason passes through this before it is printed.
 */
function secretsOf(env: NodeJS.ProcessEnv): string[] {
  const named = ENV_NAMES.filter(name => /SECRET|KEY|TOKEN|PASSWORD|DSN|HEADERS/.test(name))
    .flatMap(name => (env[name] ?? '').split(',').map(part => part.trim()))
  const passwords = urlsWithPasswords(env).flatMap(([, password]) => {
    try {
      return [password, decodeURIComponent(password)]
    } catch {
      return [password]
    }
  })
  // Longest first, so a secret that holds another is hidden whole; too short to mean anything, left alone.
  return [...new Set([...named, ...passwords])].filter(value => value.length >= 4).sort((a, b) => b.length - a.length)
}

/** Runs every check; prints the report; returns the exit code. */
export async function runDoctor(argv: string[], deps: DoctorDeps): Promise<number> {
  let json: boolean
  let proxy: { host: string, port: number } | undefined
  let hostClock: string | undefined
  try {
    const { values } = parseArgs({ args: argv, options: { 'json': { type: 'boolean' }, 'proxy': { type: 'string' }, 'host-clock': { type: 'string' } }, allowPositionals: false, strict: true })
    json = values.json ?? false
    proxy = values.proxy === undefined ? undefined : parseProxy(values.proxy)
    hostClock = values['host-clock']
    if (hostClock !== undefined && !['synced', 'unsynced', 'unknown'].includes(hostClock)) throw new Error('--host-clock: synced, unsynced or unknown')
  } catch {
    deps.out(USAGE)
    return 1
  }
  const { env } = deps
  const databaseUrl = env.DATABASE_URL ?? ''
  const checks = [
    envCheck(env),
    urlPasswordsCheck(env),
    await redisCheck(env, deps.pingRedis),
    await sealedValuesCheck(env, () => databaseUrl ? deps.sampleSealed(databaseUrl) : Promise.reject(new Error('Not tried: DATABASE_URL is not set (see the env check).'))),
    backupKeyCheck(env),
    ...await databaseChecks(databaseUrl ? () => deps.databaseState(databaseUrl) : null),
    ...hostClock ? [clockCheck(hostClock)] : [],
    ...proxy ? await proxyChecks(env, proxy, deps.proxyProbes ?? networkProbes) : []
  ]
  const secrets = secretsOf(env)
  for (const each of checks) each.message = secrets.reduce((message, secret) => message.replaceAll(secret, '***'), each.message)
  const failed = checks.filter(each => each.status === 'failed').length
  const warnings = checks.filter(each => each.status === 'warning').length
  if (json) {
    deps.out(JSON.stringify({ ok: !failed, checks }))
  } else {
    for (const each of checks) deps.out(`${each.status.padEnd(8)} ${each.name}: ${each.message}`)
    const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
    if (failed) deps.out(`${plural(failed, 'check')} failed.`)
    else if (warnings) deps.out(`No check failed; ${plural(warnings, 'warning')}.`)
    else deps.out('Every check passed.')
  }
  return failed ? 1 : 0
}

/** The migrations and last-upgrade checks, from one read of the database's state (null: DATABASE_URL is not set). */
async function databaseChecks(read: (() => Promise<DatabaseState>) | null): Promise<DoctorCheck[]> {
  const state = read ? await read().catch((error: unknown) => error instanceof Error ? error : new Error(String(error))) : new Error('Not tried: DATABASE_URL is not set (see the env check).')
  return [migrationsCheck(state), lastUpgradeCheck(state)]
}

/**
 * Core's migrations the database lacks, as `status` reads them (`pendingMigrations`, from the image's own migrations
 * folder), and its newest upgrade_history row. Selects only.
 */
export async function readDatabaseState(db: Database, migrationsDir: string): Promise<DatabaseState> {
  try {
    const [{ core }, [last]] = await Promise.all([pendingMigrations(db, { core: migrationsDir }), listUpgrades(db, { limit: 1 })])
    return { pendingCore: core, lastUpgrade: last ? { shadeTo: last.shadeTo, ranAt: last.ranAt, ranBy: last.ranBy } : null }
  } catch (error) {
    // The driver's reason, not drizzle's query text.
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error
    throw new Error(`Cannot read the migrations or the upgrade history: ${cause instanceof Error ? cause.message : String(cause)}`, { cause: error })
  }
}

/**
 * Up to `SEALED_SAMPLE_ROWS` rows of each of core's stores sealed with the vault (plugins' secret settings, providers'
 * secrets, webhook signing secrets), their sealed values. Selects only. The team's two-factor secrets (Better Auth's
 * encryption) and plugins' own tables are not sampled.
 */
export async function sampleSealedValues(db: Database): Promise<string[]> {
  let rows
  try {
    rows = await Promise.all([
      db.select({ sealed: plugins.secrets }).from(plugins).where(ne(plugins.secrets, {})).limit(SEALED_SAMPLE_ROWS),
      db.select({ sealed: providerSettings.secrets }).from(providerSettings).where(ne(providerSettings.secrets, {})).limit(SEALED_SAMPLE_ROWS),
      db.select({ sealed: webhookEndpoints.secretSealed }).from(webhookEndpoints).limit(SEALED_SAMPLE_ROWS)
    ])
  } catch (error) {
    // The driver's reason (a table that is not there: migrations not run), not drizzle's query text.
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error
    throw new Error(`Cannot read the stored sealed values: ${cause instanceof Error ? cause.message : String(cause)}. Are the migrations applied?`, { cause: error })
  }
  const [pluginRows, providerRows, webhookRows] = rows
  return [
    ...[...pluginRows, ...providerRows].flatMap(row => Object.values(row.sealed)),
    ...webhookRows.map(row => row.sealed)
  ]
}

async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  return runDoctor(argv, {
    env: process.env,
    pingRedis: async (url) => {
      const redis = createRedisPorts(url, { name: 'shade-doctor', onError: () => {} })
      try {
        await checkRedis(redis, url, REDIS_TIMEOUT_MS)
      } finally {
        await redis.close()
      }
    },
    sampleSealed: async (url) => {
      const db = createDb(url, { max: 1 })
      try {
        await checkDatabase(db, url)
        return await sampleSealedValues(db)
      } finally {
        await db.$client.end()
      }
    },
    databaseState: async (url) => {
      const db = createDb(url, { max: 1 })
      try {
        await checkDatabase(db, url)
        return await readDatabaseState(db, readReleasePaths(process.env).migrationsDir)
      } finally {
        await db.$client.end()
      }
    },
    out: line => console.log(line)
  })
}

// Run only when executed directly (the source or the bundled console/doctor.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}

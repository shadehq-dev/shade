/**
 * Checks what an instance needs to run and prints one report (decision 0007 point 13): the environment, which of its
 * secrets were generated and which set (decision 0004 point 17), the passwords in its connection URLs, Redis, the stored sealed values against APP_SECRET and APP_SECRET_PREVIOUS, the backup key,
 * where the backup target and its keys come from (the backup secrets folder or the environment), the fresh-instance state (an owner exists, a worker's heartbeat answers in Redis, a backup target is set), whether `SHADE_TRUST_PROXY_IDS` matches a router in front of the instance, core's migrations the database lacks and the last upgrade it recorded, and — when `SHADE_MODULE_CATALOGUE` names one — the module catalogue's signed index (batch RS6c). It reads only: nothing is written, sealed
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
import { createDb, runningRoleProblems, type Database } from '@shadestack/core/db'
import { catalogueSourceOf, createVault, fetchCatalogueIndex, lastWorkerHeartbeat, loadReleaseKeys, narrowViewProblems, openSealed, ownerSetupOpen, parseBackupKey, readKeptSecretsCopy, rowSecurityProblems, sampleSealedValues as sampleCoreSealedValues, verifyCatalogueIndex, type CatalogueSource } from '@shadestack/core/services'
import { listUpgrades, pendingMigrations } from '@shadestack/core/upgrades'
import { readAppSecret, readAppSecretPrevious, readBackupKey, readConfig, readRedisUrl, readReleasePaths } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'
import { backupTargetOrigin, backupTargetProblem, backupTargetSources, resolveBackupTarget, type BackupTargetOrigin, type BackupTargetSource } from '../backup-target.ts'
import { keptSecretsFingerprint, roleOf, secretSources, type SecretSource } from '../instance-secrets.ts'
import { hideSecrets, secretsOf, urlsWithPasswords } from './secrets.ts'
import { checkDatabase, checkRedis } from '../bootstrap/start.ts'
import { ACCOUNT_API_PREFIX } from '../routes/account.ts'
import { createRedisPorts } from '../redis/driver.ts'
import { clockCheck, networkProbes, parseProxy, proxyChecks, type ProxyProbes } from '../deploy/proxy-checks.ts'

const USAGE = 'usage: doctor [--json] [--proxy <host:port>] [--host-clock synced|unsynced|unknown]'

/** How long Redis has to answer. */
const REDIS_TIMEOUT_MS = 3000
/** How long the public address has to answer. */
const OUTSIDE_TIMEOUT_MS = 5000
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
  /** Where the instance's secrets came from (`readEnvFiles`, which the doctor runs without generating any); none without SHADE_SECRETS_DIR. */
  secretSources?: readonly SecretSource[]
  /** Where the backup target came from, by variable (`readEnvFiles`); none given, the environment. */
  backupTargetSources?: readonly BackupTargetSource[]
  /** Why the backup target file could not be used (`readEnvFiles` with `backupTarget: 'report'`); null when it could. */
  backupTargetProblem?: string | null
  /** A browser's preflight (OPTIONS) at `url`: the status and whether `access-control-allow-methods` came back; throws with why when nothing answers. */
  askOutside?: (url: string) => Promise<{ status: number, allowsMethods: boolean }>
  /** Whether the instance has an owner (any team member), from the database at `url`; throws with why, never with the password. */
  hasOwner?: (url: string) => Promise<boolean>
  /** The last worker heartbeat, from the Redis at `url`; throws with why when Redis does not answer, never with the password. */
  heartbeat?: (url: string) => Promise<{ worker: string, at: number } | null>
  /** The catalogue's signed index, read from `source` (the catalogue check, batch RS6c); the real fetch when not given. */
  fetchCatalogueIndex?: (source: CatalogueSource) => Promise<unknown>
  /** What the proxy's checks reach it with (`--proxy`). */
  proxyProbes?: ProxyProbes
  out: (line: string) => void
}

/**
 * What the database says of its upgrades: core's migrations it lacks (by tag) and its newest `upgrade_history` row; and
 * whether the owner confirmed a kept copy of the secrets this container runs with (decision 0004 point 17).
 */
export interface DatabaseState {
  /** Why DATABASE_URL's role may not run SHADE (`runningRoleProblems`): empty when it may. */
  roleProblems: string[]
  /** The tables without row-level security (`rowSecurityProblems`): empty when every one has it. */
  noRowSecurity: string[]
  /** What is wrong with the narrow views of accounts and organisation members (`narrowViewProblems`): empty when nothing. */
  narrowViews: string[]
  pendingCore: string[]
  lastUpgrade: { shadeTo: string, ranAt: Date, ranBy: string } | null
  keptCopy?: { known: boolean, confirmed: boolean, confirmedAt: string | null }
}

const check = (name: string, status: DoctorStatus, message: string): DoctorCheck => ({ name, status, message })

/** The environment, through the same parse the API starts with. */
export function envCheck(env: NodeJS.ProcessEnv): DoctorCheck {
  const read = readConfig(env)
  if ('problems' in read) return check('env', 'failed', `The API refuses to start with this environment: ${read.problems.join('; ')}`)
  return check('env', 'ok', 'The environment is valid: the API starts with it.')
}

/**
 * Which of the instance's secrets SHADE generated into SHADE_SECRETS_DIR and which the environment sets, by name; a
 * warning for one not generated yet, and the reminder to keep a copy of a generated backup key.
 */
export function secretsCheck(env: NodeJS.ProcessEnv, sources: readonly SecretSource[]): DoctorCheck {
  if (!env.SHADE_SECRETS_DIR) return check('secrets', 'ok', 'SHADE_SECRETS_DIR is not set: every secret comes from the environment, and none is generated.')
  const named = (origin: SecretSource['origin']) => sources.filter(source => source.origin === origin).map(source => source.name)
  const generated = named('generated')
  const set = named('set')
  const missing = named('missing')
  const parts = [
    generated.length ? `Generated on the first start, kept in SHADE_SECRETS_DIR: ${generated.join(', ')}.` : '',
    set.length ? `Set in the environment: ${set.join(', ')}.` : '',
    generated.some(name => name === 'APP_SECRET' || name === 'SHADE_BACKUP_KEY') ? 'Keep a copy of APP_SECRET and SHADE_BACKUP_KEY apart from this server: a lost server takes the folder\'s copies with it, and a backup restored elsewhere opens neither its files without the key nor its sealed values without APP_SECRET (the kept-copy check says whether the owner confirmed one).' : ''
  ].filter(Boolean)
  if (missing.length) return check('secrets', 'warning', [`Not generated yet: ${missing.join(', ')}. The first start generates them (deploy/compose.yml runs generate-secrets before the database).`, ...parts].join(' '))
  // Secrets the environment sets while SHADE_SECRETS_DIR holds the generated ones: the compose secrets (the volumes,
  // or the server profile's files) keep a secret out of the container's environment, where `docker inspect` shows every
  // variable. The connection passwords, the backup key and APP_SECRET are the ones to move; a provider's SMTP password
  // is not an environment variable at all (it is sealed in the database), so it is not listed here.
  if (set.length) {
    return check('secrets', 'warning', [`${set.join(', ')} ${set.length === 1 ? 'comes' : 'come'} from the environment, not from SHADE_SECRETS_DIR's files: the compose secrets (or the server profile's files) keep a secret out of the container's environment, where docker inspect shows every variable. Move ${set.length === 1 ? 'it' : 'them'} there.`, ...parts].join(' '))
  }
  return check('secrets', 'ok', parts.join(' '))
}

/**
 * `SHADE_TRUST_PROXY_IDS` against where the API answers: a public https `SHADE_API_URL` means a router sits in front
 * (the own-server profile's Caddy, Coolify's proxy), and with the trust off every request gets a new id, so a trace
 * cannot run through the router. Warned there; off is fine without a router, on is fine behind one's own.
 */
export function trustProxyCheck(env: NodeJS.ProcessEnv): DoctorCheck {
  const name = 'trust-proxy'
  const on = env.SHADE_TRUST_PROXY_IDS === 'true' || env.SHADE_TRUST_PROXY_IDS === '1'
  if (on) return check(name, 'ok', 'SHADE_TRUST_PROXY_IDS is on: the proxy in front is the operator\'s own, so an incoming X-Request-Id is kept and a trace runs through the proxy (decision 0018 point 11.1).')
  const address = (env.SHADE_API_URL ?? '').trim()
  let behindRouter: boolean
  try {
    const url = new URL(address)
    behindRouter = url.protocol === 'https:' && !isLocalHost(url.hostname)
  } catch {
    behindRouter = false
  }
  if (behindRouter) {
    return check(name, 'warning', `SHADE_TRUST_PROXY_IDS is off while SHADE_API_URL is a public https address (${address}), so the instance sits behind a router: every request gets a new id and a trace cannot run through it. Set SHADE_TRUST_PROXY_IDS=true when the proxy in front is yours (decision 0018 point 11.1).`)
  }
  return check(name, 'ok', 'SHADE_TRUST_PROXY_IDS is off: no router in front, so every request gets its own id.')
}

/** How old a worker heartbeat may be before background work counts as not running (the admin's screens use two minutes). */
const HEARTBEAT_STALE_MS = 2 * 60_000

/**
 * The fresh-instance check: whether the instance has its owner (any team member), whether a worker's heartbeat answers
 * in Redis, and whether a backup target is set — the three things a new instance still needs. The module catalogue,
 * when `SHADE_MODULE_CATALOGUE` names one, is the `catalogue` check beside this one. Reads only.
 */
export async function freshInstanceCheck(env: NodeJS.ProcessEnv, read: {
  hasOwner?: () => Promise<boolean>
  heartbeat?: () => Promise<{ worker: string, at: number } | null>
  backupTargetSources?: readonly BackupTargetSource[]
  now?: () => number
}): Promise<DoctorCheck> {
  const name = 'fresh-instance'
  if (!read.hasOwner && !read.heartbeat) return check(name, 'ok', 'Not tried: this run has no database or Redis to ask.')
  const parts: string[] = []
  let status: DoctorStatus = 'ok'
  const worse = (next: DoctorStatus) => {
    if (next === 'failed' || (next === 'warning' && status === 'ok')) status = next
  }
  if (read.hasOwner) {
    try {
      if (await read.hasOwner()) parts.push('An owner exists.')
      else {
        const adminUrl = (env.SHADE_ADMIN_URL?.trim() || env.SHADE_API_URL?.trim() || '').replace(/\/+$/, '')
        parts.push(`No owner yet: this instance is fresh. Create the owner at ${adminUrl ? `${adminUrl}/create-owner` : `the admin’s /create-owner`} (the admin container's log prints the one-time code).`)
        worse('warning')
      }
    } catch (error) {
      parts.push(`The owner could not be read: ${error instanceof Error ? error.message : String(error)}.`)
      worse('warning')
    }
  }
  if (read.heartbeat) {
    try {
      const last = await read.heartbeat()
      const now = (read.now ?? Date.now)()
      if (!last) {
        parts.push('No worker heartbeat in Redis: background work is not running. Every instance has a worker (the small profile runs it in the same container); start it, or see its log.')
        worse('failed')
      } else if (now - last.at > HEARTBEAT_STALE_MS) {
        parts.push(`The last worker heartbeat is ${Math.round((now - last.at) / 1000)} seconds old (from ${last.worker}): background work is not running. Start the worker container, or see its log.`)
        worse('failed')
      } else {
        parts.push(`Worker heartbeat ${Math.round((now - last.at) / 1000)} seconds ago, from ${last.worker}.`)
      }
    } catch (error) {
      parts.push(`The worker heartbeat could not be read: ${error instanceof Error ? error.message : String(error)}.`)
      worse('warning')
    }
  }
  const target = backupTargetOrigin(read.backupTargetSources?.length ? read.backupTargetSources : resolveBackupTarget({ ...env }, null))
  if (!target) {
    parts.push('No backup target is set, so no backups are taken: set one with node console/backup-target.mjs set in the admin container, or SHADE_BACKUP_URL and the bucket\'s keys in the environment.')
    worse('warning')
  }
  return check(name, status, parts.join(' '))
}

/**
 * Whether the owner confirmed that a copy of APP_SECRET and SHADE_BACKUP_KEY, as this container has them, is kept apart
 * from the server (`POST /api/backups/kept-copy`, an admin signed in themselves). A warning until someone does, and
 * again once either secret changes.
 */
export function keptCopyCheck(state: DatabaseState | Error, role: string | undefined = process.env.SHADE_API_ROLE): DoctorCheck {
  if (state instanceof Error) return check('kept-copy', 'warning', `Cannot tell whether the owner confirmed a copy of APP_SECRET and SHADE_BACKUP_KEY: ${state.message}`)
  const copy = state.keptCopy
  if (copy && !copy.known) {
    // Only the public role is built without the backup key; anywhere else the key is missing from the environment itself.
    if (role === 'public') return check('kept-copy', 'ok', 'Not checked in this container, which holds no backup key: run the doctor in the admin container.')
    return check('kept-copy', 'ok', 'Not checked: this container environment holds no APP_SECRET or SHADE_BACKUP_KEY to check a kept copy of (see the secrets check).')
  }
  if (copy?.confirmed) return check('kept-copy', 'ok', `The owner confirmed on ${copy.confirmedAt} that a copy of APP_SECRET and SHADE_BACKUP_KEY is kept apart from this server.`)
  return check('kept-copy', 'warning', 'Not confirmed: nobody has confirmed that a copy of APP_SECRET and SHADE_BACKUP_KEY, as they are now, is kept apart from this server. Without them a backup restored elsewhere opens neither its files nor its sealed values. An admin confirms it, signed in themselves (POST /api/backups/kept-copy).')
}

/** A password a URL holds as it is: unreserved characters and sub-delimiters, or percent-encoded (valid UTF-8). */
const URL_SAFE = /^(?:[A-Za-z0-9\-._~!$&'()*+,;=]|%[0-9A-Fa-f]{2})*$/

function urlSafe(password: string): boolean {
  if (!URL_SAFE.test(password)) return false
  try {
    decodeURIComponent(password)
    return true
  } catch {
    return false
  }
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

/** The public role reads no backup setting: the backup checks say so there. */
const NOT_IN_PUBLIC = 'Not used in this container: the public role reads no backup settings (run the doctor in the admin container).'

/** The backup key is there and usable when backups are on (SHADE_BACKUP_URL); a warning while they are off. */
export function backupKeyCheck(env: NodeJS.ProcessEnv): DoctorCheck {
  if (roleOf(env) === 'public') return check('backup-key', 'ok', NOT_IN_PUBLIC)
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

/**
 * Where the backup target and the bucket's keys come from, by variable: the file in the backup secrets folder
 * (`node console/backup-target.mjs set`) or the environment, which wins over it. Never a key; the target's address only.
 * `sources` is what `readEnvFiles` found; none given, every variable set is the environment's. Failed when the file
 * could not be used (`problem`).
 */
export function backupTargetCheck(env: NodeJS.ProcessEnv, sources: readonly BackupTargetSource[] = [], problem: string | null = null): DoctorCheck {
  if (roleOf(env) === 'public') return check('backup-target', 'ok', NOT_IN_PUBLIC)
  if (problem) return check('backup-target', 'failed', problem)
  const found = sources.length ? sources : resolveBackupTarget({ ...env }, null)
  const origin = backupTargetOrigin(found)
  if (!origin) return check('backup-target', 'ok', 'No backup target: set one in the admin container with node console/backup-target.mjs set, or SHADE_BACKUP_URL and the bucket\'s keys in the environment.')
  const names = (from: BackupTargetOrigin) => found.filter(source => source.origin === from).map(source => source.name).join(', ')
  const parts = [
    ...origin !== 'environment' ? [`from the backup-target command's file: ${names('file')}`] : [],
    ...origin !== 'file' ? [`set in the environment${origin === 'both' ? ', which wins over the file' : ''}: ${names('environment')}`] : []
  ]
  return check('backup-target', 'ok', `Backups go to ${env.SHADE_BACKUP_URL}; ${parts.join('; ')}.`)
}

/** A host only this machine reaches: the outside route cannot be tried from here. */
function isLocalHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '::1' || hostname === '[::1]' || /^127\./.test(hostname)
}

/**
 * The account API answers on the address visitors use (SHADE_ACCOUNT_URL, else SHADE_API_URL): a browser's preflight for
 * the account session, which only the public role answers (204, with the methods it allows) and no database is read for. A 404 means the proxy sends
 * the account API to a container that does not serve it (the admin), or on without its prefix. Skipped, with a note,
 * when no address is set or it is this machine's own.
 */
export async function outsideRouteCheck(env: NodeJS.ProcessEnv, ask: NonNullable<DoctorDeps['askOutside']>): Promise<DoctorCheck> {
  const name = 'account-route'
  const address = (env.SHADE_ACCOUNT_URL?.trim() || env.SHADE_API_URL?.trim() || '').replace(/\/+$/, '')
  let host: string
  try {
    host = new URL(address).hostname
  } catch {
    return check(name, 'ok', 'Not tried: no usable address in SHADE_ACCOUNT_URL or SHADE_API_URL.')
  }
  if (isLocalHost(host)) return check(name, 'ok', `Not tried: ${address} is this machine's own address, not a public one.`)
  const url = `${address}${ACCOUNT_API_PREFIX}/session`
  let answer: { status: number, allowsMethods: boolean }
  try {
    answer = await ask(url)
  } catch (error) {
    return check(name, 'warning', `Could not reach ${url}: ${error instanceof Error ? error.message : String(error)}. Visitors' forms and sign-in need it to answer; from inside the server it may only be that the address does not resolve there.`)
  }
  const { status } = answer
  if (status === 404) return check(name, 'failed', `${url} answers 404: the proxy sends ${ACCOUNT_API_PREFIX} to the admin container, which does not serve it, or strips the prefix on the way to the admin. Send ${ACCOUNT_API_PREFIX}/* to the public container, with its prefix kept.`)
  if (status >= 500) return check(name, 'warning', `${url} answers ${status}: SHADE is starting, in maintenance or not ready, or the proxy has no healthy container to send it to. Try again in a moment.`)
  if (status !== 204 || !answer.allowsMethods) return check(name, 'warning', `${url} answered ${status}, not as SHADE's account API does (a redirect, an access gate or another server).`)
  return check(name, 'ok', `${ACCOUNT_API_PREFIX} answers on ${address}.`)
}

/**
 * The module catalogue (batch RS6c, audit E3): when `SHADE_MODULE_CATALOGUE` names an address or a mirror folder, its
 * signed `index.json` is reachable and verifies against the image's release keys. Not set: no first-run step, and a
 * flavour install uses the default address (RS6d gates this check on `SHADE_FLAVOUR` too). Unreachable is a warning;
 * an index that fails its signature is a failure.
 */
export async function catalogueCheck(env: NodeJS.ProcessEnv, fetchIndex: (source: CatalogueSource) => Promise<unknown>): Promise<DoctorCheck> {
  const name = 'catalogue'
  const source = catalogueSourceOf(env.SHADE_MODULE_CATALOGUE)
  if (!source) return check(name, 'ok', 'SHADE_MODULE_CATALOGUE is not set: no first-run step; a flavour install uses the project\'s default catalogue address.')
  try {
    const index = verifyCatalogueIndex(await fetchIndex(source), loadReleaseKeys())
    return check(name, 'ok', `The catalogue at ${source.kind === 'address' ? source.url.origin : source.dir} answers: index sequence ${index.sequence} of ${index.date}, signed by "${index.signedBy}".`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/not signed by a release key|not valid|refused/.test(message)) return check(name, 'failed', `The catalogue's index is refused: ${message}`)
    return check(name, 'warning', `Could not read the catalogue's index at ${source.kind === 'address' ? source.url.origin : source.dir}: ${message}`)
  }
}

/**
 * DATABASE_URL's role (decision 0007 point 9): no superuser, no BYPASSRLS, no table, schema or database of its own,
 * and no member of a role that is or has one, or row-level security would not hold for it. The API refuses to start
 * otherwise (`runningRoleProblems`).
 */
export function databaseRoleCheck(state: DatabaseState | Error): DoctorCheck {
  if (state instanceof Error) return check('database-role', 'warning', 'Not read: the database could not be read (see the migrations check).')
  if (!state.roleProblems.length) return check('database-role', 'ok', 'DATABASE_URL\'s role owns no table, schema or database, is no superuser, has no BYPASSRLS and is a member of no role that has one of these.')
  return check('database-role', 'failed', `The API refuses to start: ${state.roleProblems.join('; ')}. Give DATABASE_URL the role that owns nothing (shade_app in the deployment templates), and the owner DATABASE_OWNER_URL.`)
}

/** Every table has row-level security on (decision 0019 point 8.2); failed with the ones that have not, as the start refuses them. */
export function rowSecurityCheck(state: DatabaseState | Error): DoctorCheck {
  if (state instanceof Error) return check('row-security', 'warning', 'Not read: the database could not be read (see the migrations check).')
  const missing = state.noRowSecurity
  if (!missing.length && !state.narrowViews.length) return check('row-security', 'ok', 'Every table has row-level security on.')
  if (!missing.length) {
    return check('row-security', 'failed', `The narrow views plugins read accounts through are not as made: ${state.narrowViews.join('; ')}. `
      + 'Run node console/migrate.mjs in the admin container, or start it with MIGRATE_ON_START: the owner makes them again after the migrations.')
  }
  const shown = missing.slice(0, 5).join(', ') + (missing.length > 5 ? `, and ${missing.length - 5} more` : '')
  return check('row-security', 'failed', `Row-level security is off on ${missing.length === 1 ? 'a table' : `${missing.length} tables`} (${shown}): the API refuses to start. `
    + 'Run node console/migrate.mjs in the admin container, or start it with MIGRATE_ON_START: the owner switches it on after the migrations.')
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
  const redisUrl = readRedisUrl(env)
  const checks = [
    envCheck(env),
    secretsCheck(env, deps.secretSources ?? []),
    urlPasswordsCheck(env),
    trustProxyCheck(env),
    await redisCheck(env, deps.pingRedis),
    await sealedValuesCheck(env, () => databaseUrl ? deps.sampleSealed(databaseUrl) : Promise.reject(new Error('Not tried: DATABASE_URL is not set (see the env check).'))),
    backupKeyCheck(env),
    backupTargetCheck(env, deps.backupTargetSources, deps.backupTargetProblem ?? null),
    await freshInstanceCheck(env, {
      hasOwner: deps.hasOwner && databaseUrl ? () => deps.hasOwner!(databaseUrl) : undefined,
      heartbeat: deps.heartbeat && redisUrl ? () => deps.heartbeat!(redisUrl) : undefined,
      backupTargetSources: deps.backupTargetSources
    }),
    ...await databaseChecks(databaseUrl ? () => deps.databaseState(databaseUrl) : null),
    await outsideRouteCheck(env, deps.askOutside ?? askOutside),
    await catalogueCheck(env, deps.fetchCatalogueIndex ?? fetchCatalogueIndex),
    ...hostClock ? [clockCheck(hostClock)] : [],
    ...proxy ? await proxyChecks(env, proxy, deps.proxyProbes ?? networkProbes) : []
  ]
  const secrets = secretsOf(env)
  for (const each of checks) each.message = hideSecrets(each.message, secrets)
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
  return [databaseRoleCheck(state), rowSecurityCheck(state), migrationsCheck(state), lastUpgradeCheck(state), keptCopyCheck(state)]
}

/**
 * Core's migrations the database lacks, as `status` reads them (`pendingMigrations`, from the image's own migrations
 * folder), its newest upgrade_history row, and the owner's confirmed copy of the secrets `fingerprint` hashes. Selects only.
 */
export async function readDatabaseState(db: Database, migrationsDir: string, fingerprint: string | null = null): Promise<DatabaseState> {
  try {
    const [roleProblems, noRowSecurity, narrowViews, { core }, [last], keptCopy] = await Promise.all([runningRoleProblems(db), rowSecurityProblems(db), narrowViewProblems(db), pendingMigrations(db, { core: migrationsDir }), listUpgrades(db, { limit: 1 }), readKeptSecretsCopy({ db }, fingerprint)])
    return { roleProblems, noRowSecurity, narrowViews, pendingCore: core, lastUpgrade: last ? { shadeTo: last.shadeTo, ranAt: last.ranAt, ranBy: last.ranBy } : null, keptCopy }
  } catch (error) {
    // The driver's reason, not drizzle's query text.
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error
    throw new Error(`Cannot read the migrations or the upgrade history: ${cause instanceof Error ? cause.message : String(cause)}`, { cause: error })
  }
}

/**
 * Up to `SEALED_SAMPLE_ROWS` rows of each of core's stores sealed with the vault, their sealed values, each read by
 * the store's owner (core's `sampleSealedValues`). Selects only.
 */
export async function sampleSealedValues(db: Database): Promise<string[]> {
  try {
    return await sampleCoreSealedValues({ db }, SEALED_SAMPLE_ROWS)
  } catch (error) {
    // The driver's reason (a table that is not there: migrations not run), not drizzle's query text.
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error
    throw new Error(`Cannot read the stored sealed values: ${cause instanceof Error ? cause.message : String(cause)}. Are the migrations applied?`, { cause: error })
  }
}

/** One preflight at `url`, redirects not followed, bounded in time. */
async function askOutside(url: string): Promise<{ status: number, allowsMethods: boolean }> {
  const response = await fetch(url, { method: 'OPTIONS', headers: { 'access-control-request-method': 'GET' }, redirect: 'manual', signal: AbortSignal.timeout(OUTSIDE_TIMEOUT_MS) })
  await response.body?.cancel()
  return { status: response.status, allowsMethods: response.headers.has('access-control-allow-methods') }
}

async function main(argv: string[]): Promise<number> {
  // It reads only: a secret not generated yet is reported, not made, and so is a backup target file that cannot be used.
  loadEnvFiles(process.env, { generate: false, backupTarget: 'report' })
  return runDoctor(argv, {
    env: process.env,
    secretSources: secretSources(),
    backupTargetSources: backupTargetSources(),
    backupTargetProblem: backupTargetProblem(),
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
        return await readDatabaseState(db, readReleasePaths(process.env).migrationsDir, keptSecretsFingerprint(process.env))
      } finally {
        await db.$client.end()
      }
    },
    hasOwner: async (url) => {
      const db = createDb(url, { max: 1 })
      try {
        await checkDatabase(db, url)
        return !(await ownerSetupOpen({ db }))
      } finally {
        await db.$client.end()
      }
    },
    heartbeat: async (url) => {
      const redis = createRedisPorts(url, { name: 'shade-doctor', onError: () => {} })
      try {
        await checkRedis(redis, url, REDIS_TIMEOUT_MS)
        return await lastWorkerHeartbeat(redis.ports.cache)
      } finally {
        await redis.close()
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

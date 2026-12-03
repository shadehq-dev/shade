import { createHash, randomBytes } from 'node:crypto'
import { closeSync, fchmodSync, fsyncSync, linkSync, openSync, readdirSync, readFileSync, rmSync, writeSync } from 'node:fs'
import { join } from 'node:path'

/*
 * The instance's secrets, generated on its first start (decision 0004 point 17): what SHADE_SECRETS_DIR holds, one
 * file per secret, named as its variable, in the folder of those who read it (`SecretFolder`). A container mounts only
 * the folders it needs, so the public role never holds the database's superuser password or the backup key. A value
 * set in the environment (or the env file) always wins; only an unset or empty one is taken from the folder, and
 * generated there when the folder has none yet. Every container reads the same files: a file is created whole or not
 * at all (written aside, then linked in, which fails when another process got there first), and whoever loses reads
 * the winner's.
 */

/**
 * Who reads a secret, one volume each in deploy/compose.yml: `app` every API container (and Postgres and Redis their
 * own passwords), `owner` the admin (and Postgres), `backup` the admin and the worker (and the rehearsal's Postgres),
 * `backup-role` the worker (and Postgres: the backup role's password, apart from the backup key), `database` the
 * database's container only.
 */
export type SecretFolder = 'app' | 'owner' | 'backup' | 'backup-role' | 'database'

/** The container roles that load a secret into their environment (SHADE_API_ROLE; `all` loads what any of them does). */
export type SecretRole = 'admin' | 'public' | 'worker' | 'all'

/** A secret SHADE generates when it is not set. */
export interface InstanceSecret {
  name: string
  folder: SecretFolder
  /** The container roles that load it; none: only the database's container reads it (its bootstrap superuser). */
  roles: readonly SecretRole[]
  /** How many random bytes, and how they are written: passwords in hex, as a connection address holds them as they are. */
  bytes: number
  encoding: 'base64' | 'hex'
  /** The connection address that takes this password when it holds none (`postgres://shade@postgres:5432/shade`). */
  url?: string
  /** Read by Redis too (its group: deploy/compose.yml), so readable by the folder's group as well as its owner. */
  group?: boolean
}

const API: readonly SecretRole[] = ['admin', 'public', 'worker', 'all']

export const INSTANCE_SECRETS: readonly InstanceSecret[] = [
  { name: 'APP_SECRET', folder: 'app', roles: API, bytes: 48, encoding: 'base64' },
  { name: 'SHADE_DB_PASSWORD', folder: 'app', roles: API, bytes: 32, encoding: 'hex', url: 'DATABASE_URL' },
  { name: 'SHADE_DB_OWNER_PASSWORD', folder: 'owner', roles: ['admin', 'all'], bytes: 32, encoding: 'hex', url: 'DATABASE_OWNER_URL' },
  { name: 'SHADE_DB_BACKUP_PASSWORD', folder: 'backup-role', roles: ['worker', 'all'], bytes: 32, encoding: 'hex', url: 'DATABASE_BACKUP_URL' },
  { name: 'REDIS_PASSWORD', folder: 'app', roles: API, bytes: 32, encoding: 'hex', url: 'REDIS_URL', group: true },
  { name: 'SHADE_BACKUP_KEY', folder: 'backup', roles: ['admin', 'worker', 'all'], bytes: 32, encoding: 'base64' },
  { name: 'REHEARSAL_POSTGRES_PASSWORD', folder: 'backup', roles: ['worker', 'all'], bytes: 32, encoding: 'hex', url: 'SHADE_BACKUP_REHEARSAL_DATABASE_URL' },
  { name: 'POSTGRES_PASSWORD', folder: 'database', roles: [], bytes: 32, encoding: 'hex' }
]

/**
 * The secrets the owner keeps a copy of apart from the server: without them a backup restored elsewhere opens neither
 * its files (the backup key) nor its sealed values, such as providers' keys and two-factor secrets (`APP_SECRET`).
 */
export const KEPT_SECRETS = ['APP_SECRET', 'SHADE_BACKUP_KEY'] as const

/** The passwords a database keeps from its first start: generating one anew does not change what an existing database expects. */
export const DATABASE_PASSWORDS: readonly string[] = ['POSTGRES_PASSWORD', 'SHADE_DB_PASSWORD', 'SHADE_DB_OWNER_PASSWORD', 'SHADE_DB_BACKUP_PASSWORD', 'REHEARSAL_POSTGRES_PASSWORD']

/** Where a secret's value came from: `set` in the environment, `generated` into the folder (now or on an earlier start), or `missing`. */
export type SecretOrigin = 'set' | 'generated' | 'missing'

export interface SecretSource {
  name: string
  origin: SecretOrigin
}

/** A new value for `secret`. */
export function newSecret(secret: InstanceSecret): string {
  return randomBytes(secret.bytes).toString(secret.encoding)
}

/** The file's mode: its owner reads it, and Redis's password its group too. Nobody writes it again. */
export function secretFileMode(secret: InstanceSecret): number {
  return secret.group ? 0o440 : 0o400
}

/** The value in `dir`, or null when it has none. An empty file is refused: something other than SHADE wrote it. */
export function readSecretFile(dir: string, secret: InstanceSecret): string | null {
  const { name } = secret
  let text: string
  try {
    text = readFileSync(join(dir, secret.folder, name), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new Error(`${name} in SHADE_SECRETS_DIR cannot be read: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`, { cause: error })
  }
  const value = text.trim()
  if (!value) throw new Error(`${name} in SHADE_SECRETS_DIR is empty: remove the file to have it generated again, or set ${name}`)
  return value
}

/** The start of a file's name while it is written aside, before it is linked in. */
export const ASIDE = '.aside.'

/** Writes a folder's entries to disk, so a power cut cannot leave a link to a file never written. Windows cannot open a folder to sync it. */
export function syncFolder(folder: string): void {
  if (process.platform === 'win32') return
  const fd = openSync(folder, 'r')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/**
 * The value in `dir`, generated there first when it has none. Two processes starting at once get the same one: the
 * new value is written to a file of this process's own, synced to disk and linked in under the secret's name, which
 * only one link can be; the other reads what won.
 */
export function readOrCreateSecretFile(dir: string, secret: InstanceSecret): string {
  const existing = readSecretFile(dir, secret)
  if (existing !== null) return existing
  const value = newSecret(secret)
  const mode = secretFileMode(secret)
  const folder = join(dir, secret.folder)
  const aside = join(folder, `${ASIDE}${secret.name}.${process.pid}.${randomBytes(6).toString('hex')}`)
  try {
    const fd = openSync(aside, 'wx', mode)
    try {
      writeSync(fd, value)
      // The process's umask may have taken the group's bit.
      fchmodSync(fd, mode)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    syncFolder(folder)
    linkSync(aside, join(folder, secret.name))
    syncFolder(folder)
    return value
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return readSecretFile(dir, secret)!
    throw new Error(`${secret.name} cannot be generated in SHADE_SECRETS_DIR: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`, { cause: error })
  } finally {
    rmSync(aside, { force: true })
  }
}

/** Removes what a stopped generation left aside in `dir`'s folders; the ones removed, by folder and name. For the one command that generates, before it does. */
export function removeLeftovers(dir: string): string[] {
  const removed: string[] = []
  for (const folder of new Set(INSTANCE_SECRETS.map(secret => secret.folder))) {
    let names: string[]
    try {
      names = readdirSync(join(dir, folder))
    } catch {
      // A folder this container does not mount.
      continue
    }
    for (const name of names.filter(each => each.startsWith(ASIDE))) {
      rmSync(join(dir, folder, name), { force: true })
      removed.push(`${folder}/${name}`)
    }
  }
  return removed
}

/** `url` with `password` as its password, unless it holds one already (which wins). Where it has no user, none is added. */
export function withPassword(url: string, password: string): string {
  const start = url.indexOf('://')
  if (start < 0) return url
  const head = url.slice(0, start + 3)
  const rest = url.slice(start + 3)
  const at = rest.lastIndexOf('@')
  const userinfo = at < 0 ? '' : rest.slice(0, at)
  const colon = userinfo.indexOf(':')
  if (colon >= 0 && userinfo.slice(colon + 1)) return url
  const user = colon >= 0 ? userinfo.slice(0, colon) : userinfo
  return `${head}${user}:${encodeURIComponent(password)}@${at < 0 ? rest : rest.slice(at + 1)}`
}

/**
 * The owner's and the backup role's database settings (decision 0007 point 9), by the container roles that hold them:
 * the owner's the admin (it migrates), the backup role's the worker (it takes the backups), both `all`.
 */
const DATABASE_ROLE_SETTINGS: readonly { names: readonly string[], roles: readonly SecretRole[] }[] = [
  { names: ['DATABASE_OWNER_URL', 'SHADE_DB_OWNER_PASSWORD'], roles: ['admin', 'all'] },
  { names: ['DATABASE_BACKUP_URL', 'SHADE_DB_BACKUP_PASSWORD'], roles: ['worker', 'all'] }
]

/** The database settings `env`'s container role does not hold, whatever its host gives it (Coolify gives every container every variable). */
export function databaseSettingsNotHeld(env: NodeJS.ProcessEnv): string[] {
  const role = roleOf(env)
  return DATABASE_ROLE_SETTINGS.filter(entry => !entry.roles.includes(role)).flatMap(entry => entry.names)
}

/** `env` without the database settings its container role does not hold. */
export function withoutDatabaseRolesOthersHold(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const dropped = new Set(databaseSettingsNotHeld(env))
  return Object.fromEntries(Object.entries(env).filter(([name]) => !dropped.has(name)))
}

/** The container role `env` runs as (SHADE_API_ROLE; `all` when unset or empty). */
export function roleOf(env: NodeJS.ProcessEnv): SecretRole {
  const role = env.SHADE_API_ROLE
  return role === 'admin' || role === 'public' || role === 'worker' ? role : 'all'
}

/**
 * Fills `env` with the instance's secrets its container role loads and it does not set (an empty value is unset), each
 * from `read` (null: there is none), and gives the connection addresses without a password theirs. `role` null: every
 * secret, the database's own too, for the command that generates them all. Returns where each came from, never a value.
 */
export function resolveSecrets(env: NodeJS.ProcessEnv, read: (secret: InstanceSecret) => string | null, role: SecretRole | null = roleOf(env)): SecretSource[] {
  const sources: SecretSource[] = []
  for (const secret of INSTANCE_SECRETS) {
    if (role !== null && !secret.roles.includes(role)) continue
    let origin: SecretOrigin = 'set'
    if (!env[secret.name]) {
      const value = read(secret)
      origin = value === null ? 'missing' : 'generated'
      // An empty value already reads as unset, so a missing one is left as it is.
      if (value !== null) env[secret.name] = value
    }
    const password = env[secret.name]
    if (secret.url && password && env[secret.url]) env[secret.url] = withPassword(env[secret.url]!, password)
    sources.push({ name: secret.name, origin })
  }
  return sources
}

let loaded: SecretSource[] = []

/** Where this process's secrets came from, as `readEnvFiles` found them (none without SHADE_SECRETS_DIR). */
export function secretSources(): readonly SecretSource[] {
  return loaded
}

/** For `readEnvFiles` only. */
export function rememberSecretSources(sources: SecretSource[]): void {
  loaded = sources
}

/** The names of the secrets SHADE generated, for the System status: the owner keeps a copy of those in `KEPT_SECRETS`. */
export function generatedSecretNames(sources: readonly SecretSource[] = loaded): string[] {
  return sources.filter(source => source.origin === 'generated').map(source => source.name)
}

/**
 * What the owner's confirmation of a kept copy is tied to: a hash of `KEPT_SECRETS`' values, so a confirmation stops
 * counting once either changes (a new server generated new ones, or a restore brought another instance's). The values
 * are random and 32 bytes or more, so the hash tells nothing of them. Null where the backup key is not loaded (the
 * public role), which cannot tell.
 */
export function keptSecretsFingerprint(env: NodeJS.ProcessEnv): string | null {
  if (!env.APP_SECRET || !env.SHADE_BACKUP_KEY) return null
  const hash = createHash('sha256').update('shade-kept-secrets')
  for (const name of KEPT_SECRETS) hash.update(`\0${name}=${env[name]}`)
  return hash.digest('hex')
}

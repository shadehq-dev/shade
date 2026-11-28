import { randomBytes } from 'node:crypto'
import { chmodSync, linkSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/*
 * The instance's secrets, generated on its first start (decision 0004 point 16): what SHADE_SECRETS_DIR holds, one
 * file per secret, named as its variable. A value set in the environment (or the env file) always wins; only an unset
 * or empty one is taken from the folder, and generated there when the folder has none yet. Every container of an
 * instance mounts the same folder, so they all read the same values: a file is created whole or not at all (written
 * aside, then linked in, which fails when another container got there first), and whoever loses reads the winner's.
 */

/** A secret SHADE generates when it is not set. */
export interface InstanceSecret {
  name: string
  /** How many random bytes, and how they are written: passwords in hex, as a connection address holds them as they are. */
  bytes: number
  encoding: 'base64' | 'hex'
  /** The connection address that takes this password when it holds none (`postgres://shade@postgres:5432/shade`). */
  url?: string
  /** Read by Redis too (its group: deploy/compose.yml), so readable by the folder's group as well as its owner. */
  group?: boolean
  /** Only the database's own container reads it (its bootstrap superuser): never put into the API's environment. */
  databaseOnly?: boolean
}

export const INSTANCE_SECRETS: readonly InstanceSecret[] = [
  { name: 'APP_SECRET', bytes: 48, encoding: 'base64' },
  { name: 'SHADE_BACKUP_KEY', bytes: 32, encoding: 'base64' },
  { name: 'SHADE_DB_PASSWORD', bytes: 32, encoding: 'hex', url: 'DATABASE_URL' },
  { name: 'REDIS_PASSWORD', bytes: 32, encoding: 'hex', url: 'REDIS_URL', group: true },
  { name: 'REHEARSAL_POSTGRES_PASSWORD', bytes: 32, encoding: 'hex', url: 'SHADE_BACKUP_REHEARSAL_DATABASE_URL' },
  { name: 'POSTGRES_PASSWORD', bytes: 32, encoding: 'hex', databaseOnly: true }
]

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
export function readSecretFile(dir: string, name: string): string | null {
  let text: string
  try {
    text = readFileSync(join(dir, name), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new Error(`${name} in SHADE_SECRETS_DIR cannot be read: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`, { cause: error })
  }
  const value = text.trim()
  if (!value) throw new Error(`${name} in SHADE_SECRETS_DIR is empty: remove the file to have it generated again, or set ${name}`)
  return value
}

/**
 * The value in `dir`, generated there first when it has none. Two containers starting at once get the same one: the
 * new value is written to a file of this process's own and linked in under the secret's name, which only one link
 * can be; the other reads what won.
 */
export function readOrCreateSecretFile(dir: string, secret: InstanceSecret): string {
  const existing = readSecretFile(dir, secret.name)
  if (existing !== null) return existing
  const value = newSecret(secret)
  const mode = secretFileMode(secret)
  const aside = join(dir, `.${secret.name}.${process.pid}.${randomBytes(6).toString('hex')}`)
  try {
    writeFileSync(aside, value, { mode, flag: 'wx' })
    // The process's umask may have taken the group's bit.
    chmodSync(aside, mode)
    linkSync(aside, join(dir, secret.name))
    return value
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return readSecretFile(dir, secret.name)!
    throw new Error(`${secret.name} cannot be generated in SHADE_SECRETS_DIR: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`, { cause: error })
  } finally {
    rmSync(aside, { force: true })
  }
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
 * Fills `env` with the instance's secrets it does not set (an empty value is unset), each from `read` (null: there is
 * none), and gives the connection addresses without a password theirs. `api` false: the database's own secrets too,
 * for the command that generates them all. Returns where each came from, never a value.
 */
export function resolveSecrets(env: NodeJS.ProcessEnv, read: (secret: InstanceSecret) => string | null, api = true): SecretSource[] {
  const sources: SecretSource[] = []
  for (const secret of INSTANCE_SECRETS) {
    if (api && secret.databaseOnly) continue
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

/** The names of the secrets SHADE generated, for the System status: the owner keeps a copy of SHADE_BACKUP_KEY's. */
export function generatedSecretNames(sources: readonly SecretSource[] = loaded): string[] {
  return sources.filter(source => source.origin === 'generated').map(source => source.name)
}

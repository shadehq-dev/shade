import { randomBytes } from 'node:crypto'
import { chmodSync, closeSync, fchmodSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { ASIDE, syncFolder } from './instance-secrets.ts'

/*
 * Where the built-in backups go and the bucket's keys (decision 0007 point 9.1), kept in one file of the instance's
 * `backup` secrets folder (decision 0004 point 17: the `secrets-backup` volume, which only the admin and the worker
 * mount), set once with `node console/backup-target.mjs set` in the admin container. So a host that gives every
 * container every variable (Coolify) never hands the bucket's keys to the public container. A variable set in the
 * environment wins over its line in the file, as with the generated secrets. The public role reads no backup setting
 * at all: it drops every `SHADE_BACKUP_*` it is given (`withoutBackupSettings`) and never opens this file.
 */

/** The variables the file may hold, in the order they are listed: the target and how the bucket is reached. */
export const BACKUP_TARGET_NAMES = [
  'SHADE_BACKUP_URL',
  'SHADE_BACKUP_S3_ENDPOINT',
  'SHADE_BACKUP_S3_REGION',
  'SHADE_BACKUP_S3_ACCESS_KEY_ID',
  'SHADE_BACKUP_S3_SECRET_ACCESS_KEY',
  'SHADE_BACKUP_S3_FORCE_PATH_STYLE'
] as const

export type BackupTargetName = typeof BACKUP_TARGET_NAMES[number]
export type BackupTargetValues = Partial<Record<BackupTargetName, string>>

/** The file's name in the `backup` folder of SHADE_SECRETS_DIR. JSON, so a key with any character survives as it is. */
export const BACKUP_TARGET_FILE = 'backup-target.json'

/** Where a variable of the target came from: set in the `environment`, read from the `file`, or `unset`. */
export type BackupTargetOrigin = 'environment' | 'file' | 'unset'

export interface BackupTargetSource {
  name: BackupTargetName
  origin: BackupTargetOrigin
}

const isTargetName = (name: string): name is BackupTargetName => (BACKUP_TARGET_NAMES as readonly string[]).includes(name)

/** The file's path in `dir` (SHADE_SECRETS_DIR). */
export function backupTargetPath(dir: string): string {
  return join(dir, 'backup', BACKUP_TARGET_FILE)
}

/**
 * The file's values, or null when there is none. Anything but an object of the target's variables, each a string, is
 * refused, naming what is wrong and never a value: the file never sets another variable (`NODE_OPTIONS`).
 */
export function readBackupTargetFile(dir: string): BackupTargetValues | null {
  const path = backupTargetPath(dir)
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new Error(`${BACKUP_TARGET_FILE} in SHADE_SECRETS_DIR cannot be read: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`, { cause: error })
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`${BACKUP_TARGET_FILE} in SHADE_SECRETS_DIR is not JSON: set the target again with node console/backup-target.mjs set, or remove it with clear`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${BACKUP_TARGET_FILE} in SHADE_SECRETS_DIR is not an object of variables: set the target again with node console/backup-target.mjs set, or remove it with clear`)
  const values: BackupTargetValues = {}
  for (const [name, value] of Object.entries(parsed)) {
    if (!isTargetName(name)) throw new Error(`${BACKUP_TARGET_FILE} in SHADE_SECRETS_DIR holds ${name}, which it may not: only ${BACKUP_TARGET_NAMES.join(', ')}: set the target again with node console/backup-target.mjs set, or remove it with clear`)
    if (typeof value !== 'string') throw new Error(`${BACKUP_TARGET_FILE} in SHADE_SECRETS_DIR holds ${name} as something other than text: set the target again with node console/backup-target.mjs set, or remove it with clear`)
    if (value) values[name] = value
  }
  return values
}

/**
 * Writes `values` (an empty one is left out) as the file, replacing the one there whole: written aside under a name of
 * this process's own, readable by its owner only (0400), synced to disk and renamed over the old one, so a reader finds
 * the old file or the new one, never part of either. The folder must belong to this process's user (the image's
 * `node`, uid 1000), so the API that reads the file as that user can: run as root, the command refuses.
 */
export function writeBackupTargetFile(dir: string, values: BackupTargetValues): void {
  for (const name of Object.keys(values)) {
    if (!isTargetName(name)) throw new Error(`${name} is not part of the backup target: only ${BACKUP_TARGET_NAMES.join(', ')}`)
  }
  const folder = join(dir, 'backup')
  let owner: number
  try {
    owner = statSync(folder).uid
  } catch (error) {
    throw new Error(`The backup folder of SHADE_SECRETS_DIR (${folder}) cannot be opened: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}. Run this in the admin container, which mounts the secrets-backup volume`, { cause: error })
  }
  if (process.getuid && process.getuid() !== owner) throw new Error(`${folder} belongs to uid ${owner} and this command runs as uid ${process.getuid()}: run it as the image's own user (without -u root), so the API can read what it writes`)
  const kept = Object.fromEntries(BACKUP_TARGET_NAMES.filter(name => values[name]).map(name => [name, values[name]]))
  const aside = join(folder, `${ASIDE}${BACKUP_TARGET_FILE}.${process.pid}.${randomBytes(6).toString('hex')}`)
  try {
    const fd = openSync(aside, 'wx', 0o400)
    try {
      writeSync(fd, `${JSON.stringify(kept, null, 2)}\n`)
      fchmodSync(fd, 0o400)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    // Windows cannot rename over a file that is read-only; Linux, where the containers run, can.
    if (process.platform === 'win32') writable(backupTargetPath(dir))
    renameSync(aside, backupTargetPath(dir))
    syncFolder(folder)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    const hint = code === 'EROFS' ? ': this container mounts the secrets-backup volume read-only; run the command in the admin container' : ''
    throw new Error(`${BACKUP_TARGET_FILE} cannot be written in ${folder}: ${code ?? (error as Error).message}${hint}`, { cause: error })
  } finally {
    rmSync(aside, { force: true })
  }
}

/** Makes a read-only file writable, where it exists, so Windows replaces or removes it. */
function writable(path: string): void {
  try {
    chmodSync(path, 0o600)
  } catch {
    // None there yet.
  }
}

/** Removes the file; whether there was one. */
export function removeBackupTargetFile(dir: string): boolean {
  const path = backupTargetPath(dir)
  try {
    statSync(path)
  } catch {
    return false
  }
  if (process.platform === 'win32') writable(path)
  rmSync(path)
  syncFolder(join(dir, 'backup'))
  return true
}

/**
 * Fills the target's variables `env` does not set (an empty value is unset) from the file's `values`, and says where
 * each came from, never a value.
 */
export function resolveBackupTarget(env: NodeJS.ProcessEnv, values: BackupTargetValues | null): BackupTargetSource[] {
  return BACKUP_TARGET_NAMES.map((name) => {
    if (env[name]) return { name, origin: 'environment' }
    const value = values?.[name]
    if (!value) return { name, origin: 'unset' }
    env[name] = value
    return { name, origin: 'file' }
  })
}

/** `env` without any `SHADE_BACKUP_*`: what the public role reads, which takes no backups and holds none of their settings. */
export function withoutBackupSettings(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('SHADE_BACKUP_')))
}

let loaded: BackupTargetSource[] = []
let unusable: string | null = null

/** Where this process's backup target came from, as `readEnvFiles` found it (none in the public role). */
export function backupTargetSources(): readonly BackupTargetSource[] {
  return loaded
}

/** Why this process's backup target file could not be used, when `readEnvFiles` was asked to report it; else null. */
export function backupTargetProblem(): string | null {
  return unusable
}

/** For `readEnvFiles` only. */
export function rememberBackupTargetSources(sources: BackupTargetSource[], problem: string | null = null): void {
  loaded = sources
  unusable = problem
}

/** Where the target as a whole comes from, for the Backups card and the doctor: null without SHADE_BACKUP_URL. */
export function backupTargetOrigin(sources: readonly BackupTargetSource[]): 'file' | 'environment' | 'both' | null {
  const used = sources.filter(source => source.origin !== 'unset')
  if (!used.some(source => source.name === 'SHADE_BACKUP_URL')) return null
  const origins = new Set(used.map(source => source.origin))
  return origins.size > 1 ? 'both' : origins.has('file') ? 'file' : 'environment'
}

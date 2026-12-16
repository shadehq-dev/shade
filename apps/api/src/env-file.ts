import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { readBackupTargetFile, rememberBackupTargetSources, resolveBackupTarget } from './backup-target.ts'
import { databaseSettingsNotHeld, readOrCreateSecretFile, readSecretFile, rememberSecretSources, resolveSecrets, roleOf } from './instance-secrets.ts'

/*
 * Where the API's variables come from, before config.ts parses them (the first wins):
 * 1. the process's environment (set by whatever runs it: Docker, a container host, systemd);
 * 2. SHADE_ENV_FILE: a file of `NAME=value` lines outside the app, for self-hosting (shade-docs:
 *    content/1.getting-started/3.self-hosting.md), or several separated by commas, the first winning (a server of your
 *    own gives the admin the owner's address in a file of its own: deploy/server/compose.yml). Read in production too,
 *    and checked first: each must exist, and on Linux and macOS no one but its owner and group may read it, and no one
 *    but its owner change it;
 * 3. in development only, the repository's `.env`;
 * 4. SHADE_SECRETS_DIR: the instance's secrets, generated there on its first start (instance-secrets.ts), and the backup
 *    target with the bucket's keys where an operator set them there (backup-target.ts), on the admin and the worker.
 * The public role then drops every `SHADE_BACKUP_*`: it takes no backups and holds none of their settings.
 * config.ts then refuses an env file inside a folder SHADE serves (`servedFolderProblem`).
 */

/** What is wrong with the env file, or null. `info` is its stat (null: missing). POSIX modes only on Linux and macOS. */
export function envFileProblem(file: string, info: { isFile: boolean, mode: number } | null, platform: NodeJS.Platform = process.platform): string | null {
  if (!info) return `SHADE_ENV_FILE ${file} does not exist`
  if (!info.isFile) return `SHADE_ENV_FILE ${file} is not a file`
  // Windows has no such permission bits: there, who may read it is the file's ACL, the host's to set.
  if (platform === 'win32') return null
  if (info.mode & 0o007) return `SHADE_ENV_FILE ${file} can be read or changed by every user of the server (mode ${(info.mode & 0o777).toString(8)}): run chmod 600 ${file} (or 640, for a group)`
  if (info.mode & 0o020) return `SHADE_ENV_FILE ${file} can be changed by its group (mode ${(info.mode & 0o777).toString(8)}): run chmod 600 ${file} (or 640)`
  return null
}

/** What is wrong when the env file lies inside a folder SHADE serves over HTTP, or null. */
export function servedFolderProblem(file: string, folders: readonly string[]): string | null {
  const path = resolve(file)
  for (const folder of folders) {
    // Inside: a path down from the folder (not up, not on another drive).
    const inside = relative(resolve(folder), path)
    if (inside && !inside.startsWith('..') && !isAbsolute(inside)) {
      return `SHADE_ENV_FILE ${file} is inside ${folder}, which SHADE serves: keep it outside every served folder`
    }
  }
  return null
}

/** The files SHADE_ENV_FILE names: one, or several separated by commas. */
export function envFiles(value: string | undefined): string[] {
  return (value ?? '').split(',').map(file => file.trim()).filter(Boolean)
}

/** Sets the variables of `text` that `env` does not have yet: an empty value is unset (a container host blanks them). */
function fill(env: NodeJS.ProcessEnv, text: string): void {
  for (const [name, value] of Object.entries(parseEnv(text))) env[name] ||= value
}

export interface ReadEnvOptions {
  /** Generates the secrets SHADE_SECRETS_DIR lacks (the default); false only reads them, as the doctor does. */
  generate?: boolean
  /**
   * 'report' goes on without a backup target file that cannot be used and remembers why (`backupTargetProblem`), for the
   * commands that report or replace it (doctor, backup-target); the default stops the start.
   */
  backupTarget?: 'refuse' | 'report'
}

/**
 * Fills `env` from SHADE_ENV_FILE (always), in development the repository's `.env`, and the instance's secrets in
 * SHADE_SECRETS_DIR, without overriding what is set. Returns the problem that stops the start, or null; `loadEnvFiles`
 * prints it and exits.
 */
export function readEnvFiles(env: NodeJS.ProcessEnv = process.env, options: ReadEnvOptions = {}): string | null {
  for (const file of envFiles(env.SHADE_ENV_FILE)) {
    const stat = existsSync(file) ? statSync(file) : null
    const problem = envFileProblem(file, stat && { isFile: stat.isFile(), mode: stat.mode })
    if (problem) return problem
    fill(env, readFileSync(file, 'utf8'))
  }
  // In development the repository's .env. Done here rather than with `--env-file-if-exists`: under
  // `pnpm --parallel` (root `pnpm dev`) pnpm 10's own executable takes that flag and the API never starts.
  if (env.NODE_ENV !== 'production') {
    const dev = fileURLToPath(new URL('../../../.env', import.meta.url))
    if (existsSync(dev)) fill(env, readFileSync(dev, 'utf8'))
  }
  const dir = env.SHADE_SECRETS_DIR
  if (dir) {
    const generate = options.generate ?? true
    try {
      rememberSecretSources(resolveSecrets(env, secret => generate ? readOrCreateSecretFile(dir, secret) : readSecretFile(dir, secret)))
    } catch (error) {
      return (error as Error).message
    }
  }
  // Emptied, as below: the owner's address only where migrations run, the backup role's only where backups do.
  for (const name of databaseSettingsNotHeld(env)) if (env[name]) env[name] = ''
  if (roleOf(env) === 'public') {
    // Emptied rather than removed: an empty value is unset everywhere the API reads it (config.ts: `unsetEmpty`).
    for (const name of Object.keys(env)) if (name.startsWith('SHADE_BACKUP_')) env[name] = ''
    rememberBackupTargetSources([])
    return null
  }
  try {
    rememberBackupTargetSources(resolveBackupTarget(env, dir ? readBackupTargetFile(dir) : null))
  } catch (error) {
    if (options.backupTarget !== 'report') return (error as Error).message
    rememberBackupTargetSources(resolveBackupTarget(env, null), (error as Error).message)
  }
  return null
}

/** `readEnvFiles`, for the server and the console commands: a problem is printed and the process exits. */
export function loadEnvFiles(env: NodeJS.ProcessEnv = process.env, options: ReadEnvOptions = {}): void {
  const problem = readEnvFiles(env, options)
  if (!problem) return
  console.error(`[config] ${problem}`)
  process.exit(1)
}

/*
 * A new env file's text, for `new-env-file` and `shade install` (console/install.ts). Kept here, apart from both commands:
 * a command's module runs itself when it is the bundle being run, so one command never imports another.
 */

/** What a caller knows already; the rest is a placeholder to fill in. */
export interface EnvFileValues {
  /** Generated when left out. */
  secret?: string
  databaseUrl?: string
  redisUrl?: string
  adminUrl?: string
  accountUrl?: string
  /** `SHADE_FLAVOUR` (batch RS6d): the first run's flavour chosen without the screen, empty to ask. */
  flavour?: string
  /**
   * For a server `shade install` set up (deploy/server/compose.yml): the container role and migrating are the compose
   * file's, so the file leaves them out; the restore rehearsal's database, when the profile has one.
   */
  server?: { rehearsalDatabaseUrl?: string }
}

/** The file's text: what the API needs to start, with a new APP_SECRET; the rest commented, as in .env.example. */
export function envFileText(apiUrl: string, values: EnvFileValues = {}): string {
  const { secret = randomBytes(48).toString('base64'), server } = values
  return [
    '# SHADE\'s variables for this server (SHADE_ENV_FILE). Keep this file outside the app, readable by SHADE\'s user',
    '# only (chmod 600), and in your backups: APP_SECRET encrypts the secrets stored in the database.',
    '',
    '# Postgres: the role SHADE runs as (owns nothing, no superuser, no BYPASSRLS), its password, host and database.',
    `DATABASE_URL=${values.databaseUrl ?? 'postgres://shade_app:change-me@localhost:5432/shade'}`,
    ...server
      ? []
      : [
          '# The database\'s owner, for the migrations, and the backup role, for the backups (docs: Self-hosting, "The',
          '# database\'s roles"). A server `shade install` set up keeps them in files of their own.',
          'DATABASE_OWNER_URL=postgres://shade:change-me@localhost:5432/shade',
          '# DATABASE_BACKUP_URL=postgres://shade_backup:change-me@localhost:5432/shade'
        ],
    '# Redis (required; work in flight only): the password it is started with (--requirepass), host and port.',
    `REDIS_URL=${values.redisUrl ?? 'redis://:change-me@localhost:6379'}`,
    '# Signs sessions and encrypts stored secrets. Generated for this server; never change it once in use.',
    `APP_SECRET=${secret}`,
    '# Where the API answers, and the team opens the admin unless SHADE_ADMIN_URL gives the admin an address of its own.',
    `SHADE_API_URL=${apiUrl}`,
    values.adminUrl ? `SHADE_ADMIN_URL=${values.adminUrl}` : '# SHADE_ADMIN_URL=https://admin.example.com',
    '# The first run\'s flavour, chosen without the screen at the owner\'s first sign-in (batch RS6d): website, shop,',
    '# bookings or bare. Empty: the first run asks.',
    `SHADE_FLAVOUR=${values.flavour ?? ''}`,
    ...server
      ? []
      : [
          '# all: one process for editors and visitors. Larger sites: admin here, public in a second process.',
          'SHADE_API_ROLE=all',
          'MIGRATE_ON_START=true'
        ],
    '',
    '# Where visitors\' browsers reach the account API (forms, accounts): the site\'s own domain when its proxy passes',
    '# /api/v1/account on. Empty: SHADE_API_URL.',
    values.accountUrl ? `SHADE_ACCOUNT_URL=${values.accountUrl}` : '# SHADE_ACCOUNT_URL=https://www.example.com',
    '',
    '# Media: local (a folder; mount it as a volume) or s3 (STORAGE_S3_* in .env.example).',
    'STORAGE_DRIVER=local',
    ...server?.rehearsalDatabaseUrl
      ? [
          '',
          '# Built-in backups (decision 0007 point 9): off until SHADE_BACKUP_URL and SHADE_BACKUP_KEY are set (docs: Updating',
          '# and backups). The weekly restore rehearsal restores the latest backup into this scratch database.',
          '# SHADE_BACKUP_URL=s3://bucket/prefix',
          '# SHADE_BACKUP_KEY=',
          `SHADE_BACKUP_REHEARSAL_DATABASE_URL=${server.rehearsalDatabaseUrl}`
        ]
      : [],
    ''
  ].join('\n')
}

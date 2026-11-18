/**
 * Writes a new env file for a self-hosted SHADE (SHADE_ENV_FILE; shade-docs:
 * content/1.getting-started/3.self-hosting.md): the variables to fill in, with a freshly generated APP_SECRET,
 * readable by its owner only.
 *
 * Usage (on the server, in the production container: `node console/new-env-file.mjs …`):
 *   pnpm env:new /etc/shade/shade.env --url https://admin.example.com
 *
 * Refuses to overwrite a file (a new APP_SECRET would sign everyone out and make stored secrets unreadable).
 */
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const USAGE = 'usage: new-env-file <path> [--url https://admin.example.com]'

/** What a caller knows already; the rest is a placeholder to fill in. */
export interface EnvFileValues {
  /** Generated when left out. */
  secret?: string
  databaseUrl?: string
  redisUrl?: string
  adminUrl?: string
  userUrl?: string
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
    '# Postgres: user, password, host and database.',
    `DATABASE_URL=${values.databaseUrl ?? 'postgres://shade:change-me@localhost:5432/shade'}`,
    '# Redis (required; work in flight only): the password it is started with (--requirepass), host and port.',
    `REDIS_URL=${values.redisUrl ?? 'redis://:change-me@localhost:6379'}`,
    '# Signs sessions and encrypts stored secrets. Generated for this server; never change it once in use.',
    `APP_SECRET=${secret}`,
    '# Where the API answers, and the team opens the admin unless SHADE_ADMIN_URL gives the admin an address of its own.',
    `SHADE_API_URL=${apiUrl}`,
    values.adminUrl ? `SHADE_ADMIN_URL=${values.adminUrl}` : '# SHADE_ADMIN_URL=https://admin.example.com',
    ...server
      ? []
      : [
          '# all: one process for editors and visitors. Larger sites: admin here, public in a second process.',
          'SHADE_API_ROLE=all',
          'MIGRATE_ON_START=true'
        ],
    '',
    '# Where visitors\' browsers reach the user API (forms, accounts): the site\'s own domain when its proxy passes',
    '# /api/v1/user on. Empty: SHADE_API_URL.',
    values.userUrl ? `SHADE_USER_URL=${values.userUrl}` : '# SHADE_USER_URL=https://www.example.com',
    '',
    '# Media: local (a folder; mount it as a volume) or s3 (STORAGE_S3_* in .env.example).',
    'STORAGE_DRIVER=local',
    ...server?.rehearsalDatabaseUrl
      ? [
          '',
          '# Built-in backups (decision 0003 point 9): off until SHADE_BACKUP_URL and SHADE_BACKUP_KEY are set (docs: Updating',
          '# and backups). The weekly restore rehearsal restores the latest backup into this scratch database.',
          '# SHADE_BACKUP_URL=s3://bucket/prefix',
          '# SHADE_BACKUP_KEY=',
          `SHADE_BACKUP_REHEARSAL_DATABASE_URL=${server.rehearsalDatabaseUrl}`
        ]
      : [],
    ''
  ].join('\n')
}

/** Writes the file; refuses an existing one. Returns what to tell the user. */
export function writeEnvFile(path: string, apiUrl: string): string {
  const file = resolve(path)
  if (existsSync(file)) throw new Error(`${file} exists already: SHADE never overwrites an env file (a new APP_SECRET would make stored secrets unreadable)`)
  mkdirSync(dirname(file), { recursive: true })
  // Readable by its owner only (on Linux and macOS; on Windows its folder's access rules apply).
  writeFileSync(file, envFileText(apiUrl), { mode: 0o600, flag: 'wx' })
  return file
}

export function main(argv: string[]): number {
  let path: string | undefined
  let url: string
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { url: { type: 'string' } } })
    path = positionals[0]
    url = (values.url ?? 'https://admin.example.com').replace(/\/+$/, '')
    if (!path) throw new Error(USAGE)
  } catch (error) {
    console.error((error as Error).message)
    return 1
  }
  try {
    const file = writeEnvFile(path, url)
    console.info(`Wrote ${file} (readable by you only), with a new APP_SECRET.`)
    console.info('Fill in DATABASE_URL and REDIS_URL (and check SHADE_API_URL), then start SHADE with SHADE_ENV_FILE pointing at it.')
    return 0
  } catch (error) {
    console.error((error as Error).message)
    return 1
  }
}

// Run only when executed directly (the source or the bundled console/new-env-file.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2))
}

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { BACKUP_TARGET_FILE, backupTargetProblem, backupTargetSources, readBackupTargetFile, removeBackupTargetFile, resolveBackupTarget, withoutBackupSettings, writeBackupTargetFile } from '../src/backup-target.ts'
import { loadConfig } from '../src/config.ts'
import { readEnvFiles } from '../src/env-file.ts'
import { refusal } from './testing/config.ts'

/*
 * Where backups go and the bucket's keys, kept in a file of the `secrets-backup` volume (the admin and the worker mount
 * it; the public container never does), set once with `node console/backup-target.mjs set`. A variable set in the
 * environment wins over its line in the file, as with the generated secrets.
 */
const scratch = mkdtempSync(join(tmpdir(), 'shade-backup-target-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

let folders = 0
const instanceDir = () => {
  const dir = mkdtempSync(join(scratch, `${++folders}-`))
  for (const name of ['app', 'owner', 'backup', 'backup-role', 'database']) mkdirSync(join(dir, name))
  return dir
}
const TARGET = {
  SHADE_BACKUP_URL: 's3://voorbeeld-backups/shade',
  SHADE_BACKUP_S3_ENDPOINT: 'https://s3.nl-ams.scw.cloud',
  SHADE_BACKUP_S3_REGION: 'nl-ams',
  SHADE_BACKUP_S3_ACCESS_KEY_ID: 'file-key-id',
  SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'file-secret-access-key',
  SHADE_BACKUP_S3_FORCE_PATH_STYLE: 'true'
}
const start = (dir: string, more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  NODE_ENV: 'production',
  SHADE_SECRETS_DIR: dir,
  SHADE_API_URL: 'https://admin.example.test',
  DATABASE_URL: 'postgres://shade_app@postgres:5432/shade',
  DATABASE_BACKUP_URL: 'postgres://shade_backup@postgres:5432/shade',
  REDIS_URL: 'redis://redis:6379',
  ...more
})

describe('the backup target in the secrets-backup volume', () => {
  it('is written whole, readable by its owner only, and read back on the next start of the admin and the worker', () => {
    const dir = instanceDir()
    writeBackupTargetFile(dir, TARGET)
    expect(readdirSync(join(dir, 'backup'))).toEqual([BACKUP_TARGET_FILE])
    if (process.platform !== 'win32') expect(statSync(join(dir, 'backup', BACKUP_TARGET_FILE)).mode & 0o777).toBe(0o400)
    expect(readBackupTargetFile(dir)).toEqual(TARGET)
    for (const role of ['admin', 'worker', 'all']) {
      const env = start(dir, { SHADE_API_ROLE: role })
      expect(readEnvFiles(env), role).toBeNull()
      const { backups } = loadConfig(env)
      expect(backups, role).toMatchObject({ bucket: 'voorbeeld-backups', prefix: 'shade', region: 'nl-ams', endpoint: 'https://s3.nl-ams.scw.cloud', accessKeyId: 'file-key-id', forcePathStyle: true })
      expect(backups!.secretAccessKey === TARGET.SHADE_BACKUP_S3_SECRET_ACCESS_KEY, role).toBe(true)
    }
  })

  it('is replaced whole by the next write, which leaves nothing aside, and removed by clearing it', () => {
    const dir = instanceDir()
    writeBackupTargetFile(dir, TARGET)
    writeBackupTargetFile(dir, { SHADE_BACKUP_URL: 's3://other-bucket', SHADE_BACKUP_S3_ACCESS_KEY_ID: 'id-2', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'secret-2', SHADE_BACKUP_S3_ENDPOINT: '' })
    expect(readBackupTargetFile(dir)).toEqual({ SHADE_BACKUP_URL: 's3://other-bucket', SHADE_BACKUP_S3_ACCESS_KEY_ID: 'id-2', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'secret-2' })
    expect(readdirSync(join(dir, 'backup'))).toEqual([BACKUP_TARGET_FILE])
    expect(removeBackupTargetFile(dir)).toBe(true)
    expect(removeBackupTargetFile(dir)).toBe(false)
    expect(readBackupTargetFile(dir)).toBeNull()
  })

  it('gives way to a variable set in the environment, line by line, and says where each came from, never a value', () => {
    const dir = instanceDir()
    writeBackupTargetFile(dir, TARGET)
    const env = start(dir, { SHADE_API_ROLE: 'worker', SHADE_BACKUP_S3_ACCESS_KEY_ID: 'env-key-id', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'env-secret', SHADE_BACKUP_S3_REGION: '' })
    const sources = resolveBackupTarget(env, readBackupTargetFile(dir))
    expect(env.SHADE_BACKUP_S3_ACCESS_KEY_ID).toBe('env-key-id')
    expect(env.SHADE_BACKUP_S3_SECRET_ACCESS_KEY).toBe('env-secret')
    // An empty value is unset: a container host blanks every `${NAME:-}`.
    expect(env.SHADE_BACKUP_S3_REGION).toBe('nl-ams')
    expect(sources).toEqual([
      { name: 'SHADE_BACKUP_URL', origin: 'file' },
      { name: 'SHADE_BACKUP_S3_ENDPOINT', origin: 'file' },
      { name: 'SHADE_BACKUP_S3_REGION', origin: 'file' },
      { name: 'SHADE_BACKUP_S3_ACCESS_KEY_ID', origin: 'environment' },
      { name: 'SHADE_BACKUP_S3_SECRET_ACCESS_KEY', origin: 'environment' },
      { name: 'SHADE_BACKUP_S3_FORCE_PATH_STYLE', origin: 'file' }
    ])
    expect(JSON.stringify(resolveBackupTarget(start(dir), null))).not.toContain('secret')
    expect(resolveBackupTarget(start(dir), null).every(source => source.origin === 'unset')).toBe(true)
  })

  it('refuses a file that holds anything but the target and its keys, naming the line and never its value', () => {
    const dir = instanceDir()
    writeFileSync(join(dir, 'backup', BACKUP_TARGET_FILE), JSON.stringify({ ...TARGET, NODE_OPTIONS: '--require /tmp/evil.js' }), { mode: 0o400 })
    expect(() => readBackupTargetFile(dir)).toThrow('NODE_OPTIONS')
    expect(readEnvFiles(start(dir, { SHADE_API_ROLE: 'worker' }))).toContain('NODE_OPTIONS')
    expect(readEnvFiles(start(dir, { SHADE_API_ROLE: 'worker' }))).not.toContain('evil')
    rmSync(join(dir, 'backup', BACKUP_TARGET_FILE), { force: true })
    writeFileSync(join(dir, 'backup', BACKUP_TARGET_FILE), 'SHADE_BACKUP_URL=s3://x', { mode: 0o400 })
    expect(() => readBackupTargetFile(dir)).toThrow(BACKUP_TARGET_FILE)
    expect(() => writeBackupTargetFile(dir, { SHADE_BACKUP_CRON: '* * * * *' } as never)).toThrow('SHADE_BACKUP_CRON')
  })

  it('stops the start when it cannot be used, but the commands that report or replace it go on and say why', () => {
    const dir = instanceDir()
    writeFileSync(join(dir, 'backup', BACKUP_TARGET_FILE), 'not json', { mode: 0o400 })
    expect(readEnvFiles(start(dir, { SHADE_API_ROLE: 'admin' }))).toContain('remove it with clear')
    const env = start(dir, { SHADE_API_ROLE: 'admin', SHADE_BACKUP_S3_REGION: 'nl-ams' })
    expect(readEnvFiles(env, { backupTarget: 'report' })).toBeNull()
    expect(backupTargetProblem()).toContain('is not JSON')
    expect(backupTargetSources().filter(source => source.origin !== 'unset')).toEqual([{ name: 'SHADE_BACKUP_S3_REGION', origin: 'environment' }])
    writeBackupTargetFile(dir, TARGET)
    expect(readEnvFiles(start(dir, { SHADE_API_ROLE: 'admin' }), { backupTarget: 'report' })).toBeNull()
    expect(backupTargetProblem()).toBeNull()
  })

  it('is never read by the public role, which drops every backup setting the host gives it', () => {
    const dir = instanceDir()
    writeBackupTargetFile(dir, TARGET)
    // Coolify gives every service every variable: the public container gets the target and the keys, and no backup key.
    const env = start(dir, { SHADE_API_ROLE: 'public', SHADE_BACKUP_URL: 's3://voorbeeld-backups', SHADE_BACKUP_S3_ACCESS_KEY_ID: 'id', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'secret', SHADE_BACKUP_KEY: '', SHADE_BACKUP_REHEARSAL_DATABASE_URL: 'postgres://rehearsal@postgres-rehearsal:5432/rehearsal' })
    expect(readEnvFiles(env)).toBeNull()
    expect(Object.entries(env).filter(([name, value]) => name.startsWith('SHADE_BACKUP_') && value)).toEqual([])
    expect(loadConfig(env).backups).toBeNull()
  })
})

describe('the public role and the backup settings', () => {
  const key = randomBytes(32).toString('base64')
  const BASE = { DATABASE_URL: 'postgres://shade_app:shade_app@localhost:5432/shade', DATABASE_BACKUP_URL: 'postgres://shade_backup:shade_backup@localhost:5432/shade', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:secret@redis:6379' }
  const COOLIFY = { ...BASE, SHADE_BACKUP_URL: 's3://voorbeeld-backups', SHADE_BACKUP_S3_ACCESS_KEY_ID: 'id', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'secret' }

  it('starts with a backup target and no backup key, and takes no backups; the other roles still refuse that', () => {
    expect(loadConfig({ ...COOLIFY, SHADE_API_ROLE: 'public' }).backups).toBeNull()
    expect(loadConfig({ ...COOLIFY, SHADE_API_ROLE: 'public', SHADE_BACKUP_URL: 'not a bucket', SHADE_BACKUP_CRON: 'never' }).backups).toBeNull()
    for (const role of ['admin', 'worker', 'all']) expect(refusal({ ...COOLIFY, SHADE_API_ROLE: role })[0], role).toContain('SHADE_BACKUP_KEY is required with SHADE_BACKUP_URL')
    expect(loadConfig({ ...COOLIFY, SHADE_API_ROLE: 'worker', SHADE_BACKUP_KEY: key }).backups).not.toBeNull()
  })

  it('keeps nothing named SHADE_BACKUP_ from its environment, and leaves the others as they are', () => {
    const env = { ...COOLIFY, SHADE_API_ROLE: 'public', SHADE_BACKUP_KEY: key }
    expect(withoutBackupSettings(env)).toEqual({ ...BASE, SHADE_API_ROLE: 'public' })
    expect(env.SHADE_BACKUP_KEY).toBe(key)
  })
})

describe('the file on disk', () => {
  it('holds JSON with the variables\' names, so a value with any character survives', () => {
    const dir = instanceDir()
    const odd = 'a/b+c=d#e "f" \\g\nh'
    writeBackupTargetFile(dir, { ...TARGET, SHADE_BACKUP_S3_SECRET_ACCESS_KEY: odd })
    expect(JSON.parse(readFileSync(join(dir, 'backup', BACKUP_TARGET_FILE), 'utf8')).SHADE_BACKUP_S3_SECRET_ACCESS_KEY).toBe(odd)
    expect(readBackupTargetFile(dir)!.SHADE_BACKUP_S3_SECRET_ACCESS_KEY).toBe(odd)
  })

  it('cannot be written where the backup folder is missing, saying so', () => {
    const dir = mkdtempSync(join(scratch, 'no-backup-'))
    expect(() => writeBackupTargetFile(dir, TARGET)).toThrow(/backup/)
    expect(existsSync(join(dir, 'backup', BACKUP_TARGET_FILE))).toBe(false)
  })
})

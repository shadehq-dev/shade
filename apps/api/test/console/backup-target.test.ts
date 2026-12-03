import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { BackupTargetChange } from '@shadestack/core/services'
import { backupTargetPath, readBackupTargetFile, resolveBackupTarget, writeBackupTargetFile, type BackupTargetSource } from '../../src/backup-target.ts'
import { parseBackupTargetArgs, runBackupTarget, type BackupTargetDeps } from '../../src/console/backup-target.ts'

/* `node console/backup-target.mjs` in the admin container: where backups go, kept in the backup secrets folder. */
const scratch = mkdtempSync(join(tmpdir(), 'shade-backup-target-command-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const SECRET = 'the-secret-access-key-of-the-bucket'
const SET = ['set', '--url', 's3://voorbeeld-backups/shade', '--access-key-id', 'key-id', '--endpoint', 'http://minio:9000', '--path-style']

let dir = ''
const out: string[] = []
const err: string[] = []
const audits: BackupTargetChange[] = []
const listed: string[] = []

/** An admin container of the template: its secrets read, and what readEnvFiles found of the target. */
const admin = (more: NodeJS.ProcessEnv = {}): { env: NodeJS.ProcessEnv, sources: BackupTargetSource[] } => {
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'production',
    SHADE_API_ROLE: 'admin',
    SHADE_SECRETS_DIR: dir,
    SHADE_API_URL: 'https://admin.example.test',
    DATABASE_URL: 'postgres://shade:dbpassword@postgres:5432/shade',
    REDIS_URL: 'redis://:redispassword@redis:6379',
    APP_SECRET: 'x'.repeat(48),
    SHADE_BACKUP_KEY: randomBytes(32).toString('base64'),
    ...more
  }
  return { env, sources: resolveBackupTarget(env, readBackupTargetFile(dir)) }
}

const deps = (container = admin(), overrides: Partial<BackupTargetDeps> = {}): BackupTargetDeps => ({
  ...container,
  secret: async () => SECRET,
  list: async (source) => {
    listed.push(source.target.constructor.name)
    return 2
  },
  audit: async (change) => {
    audits.push(change)
  },
  out: line => void out.push(line),
  err: line => void err.push(line),
  ...overrides
})

beforeEach(() => {
  dir = mkdtempSync(join(scratch, 'instance-'))
  for (const name of ['app', 'owner', 'backup', 'backup-role', 'database']) mkdirSync(join(dir, name))
  for (const list of [out, err, audits, listed]) list.length = 0
})

describe('parseBackupTargetArgs', () => {
  it('reads show, clear and set, never taking the secret from a flag', () => {
    expect(parseBackupTargetArgs(['show'])).toEqual({ command: 'show' })
    expect(parseBackupTargetArgs(['clear'])).toEqual({ command: 'clear', noAudit: false })
    expect(parseBackupTargetArgs(['clear', '--no-audit'])).toEqual({ command: 'clear', noAudit: true })
    expect(parseBackupTargetArgs([...SET, '--secret-stdin'])).toEqual({
      command: 'set',
      values: { SHADE_BACKUP_URL: 's3://voorbeeld-backups/shade', SHADE_BACKUP_S3_ACCESS_KEY_ID: 'key-id', SHADE_BACKUP_S3_ENDPOINT: 'http://minio:9000', SHADE_BACKUP_S3_REGION: '', SHADE_BACKUP_S3_FORCE_PATH_STYLE: 'true' },
      secretStdin: true,
      skipCheck: false,
      noAudit: false
    })
    expect(parseBackupTargetArgs([...SET, '--no-audit'])).toMatchObject({ command: 'set', noAudit: true })
  })

  it.each([
    [['list'], /usage/],
    [['show', 'extra'], /usage/],
    [['clear', '--skip-check'], /usage/],
    [['set', '--url', 's3://voorbeeld-backups'], /required/],
    [[...SET, '--secret-access-key', 'visible-in-history'], /usage/]
  ])('refuses %j', (argv, message) => {
    expect(() => parseBackupTargetArgs(argv)).toThrow(message)
  })
})

describe('the backup-target command', () => {
  it('checks the target with the API\'s rules and the bucket, then saves it, audited with the address only', async () => {
    expect(await runBackupTarget(SET, deps())).toBe(0)
    expect(listed).toHaveLength(1)
    expect(readBackupTargetFile(dir)).toEqual({ SHADE_BACKUP_URL: 's3://voorbeeld-backups/shade', SHADE_BACKUP_S3_ACCESS_KEY_ID: 'key-id', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: SECRET, SHADE_BACKUP_S3_ENDPOINT: 'http://minio:9000', SHADE_BACKUP_S3_FORCE_PATH_STYLE: 'true' })
    expect(audits).toEqual([{ target: 's3://voorbeeld-backups/shade', endpoint: 'http://minio:9000' }])
    expect(out).toEqual([
      'The bucket answered: 2 backups in it.',
      `Saved where backups go (s3://voorbeeld-backups/shade) in ${backupTargetPath(dir)}.`,
      'Restart the admin and the worker so they read it.'
    ])
    expect([...out, ...err].join('\n')).not.toContain(SECRET)
  })

  it('shows where each variable comes from, and never a key', async () => {
    writeBackupTargetFile(dir, { SHADE_BACKUP_URL: 's3://voorbeeld-backups', SHADE_BACKUP_S3_ACCESS_KEY_ID: 'key-id', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: SECRET })
    expect(await runBackupTarget(['show'], deps(admin({ SHADE_BACKUP_S3_REGION: 'nl-ams' })))).toBe(0)
    expect(out.slice(0, 6)).toEqual([
      'SHADE_BACKUP_URL: from the file: s3://voorbeeld-backups',
      'SHADE_BACKUP_S3_ENDPOINT: not set',
      'SHADE_BACKUP_S3_REGION: set in the environment: nl-ams',
      'SHADE_BACKUP_S3_ACCESS_KEY_ID: from the file',
      'SHADE_BACKUP_S3_SECRET_ACCESS_KEY: from the file',
      'SHADE_BACKUP_S3_FORCE_PATH_STYLE: not set'
    ])
    expect(out.join('\n')).not.toContain(SECRET)
  })

  it('refuses what the API would refuse to start with, and a bucket that does not answer, saving nothing and never printing the key', async () => {
    expect(await runBackupTarget(['set', '--url', 'https://example.org/bucket', '--access-key-id', 'id'], deps())).toBe(1)
    expect(err.join('\n')).toContain('SHADE_BACKUP_URL is s3://<bucket> or s3://<bucket>/<prefix>')
    err.length = 0
    const failing = deps(admin(), { list: async () => {
      throw new Error(`InvalidAccessKeyId for ${SECRET}`)
    } })
    expect(await runBackupTarget(SET, failing)).toBe(1)
    expect(err.join('\n')).toContain('The bucket did not answer with these settings')
    expect(err.join('\n')).not.toContain(SECRET)
    expect(existsSync(backupTargetPath(dir))).toBe(false)
    expect(audits).toEqual([])
    // Asked not to check, it saves what passes the API's rules.
    expect(await runBackupTarget([...SET, '--skip-check'], failing)).toBe(0)
    expect(existsSync(backupTargetPath(dir))).toBe(true)
  })

  it('says which variables the environment sets, as they win over the file', async () => {
    expect(await runBackupTarget(SET, deps(admin({ SHADE_BACKUP_S3_REGION: 'eu-central-1' })))).toBe(0)
    expect(out).toContain('Set in the environment, which wins over the file: SHADE_BACKUP_S3_REGION.')
  })

  it('replaces a target read from the file with the new one, not with the old file\'s values', async () => {
    writeBackupTargetFile(dir, { SHADE_BACKUP_URL: 's3://old-bucket', SHADE_BACKUP_S3_ACCESS_KEY_ID: 'old-id', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'old-secret', SHADE_BACKUP_S3_REGION: 'old-region' })
    expect(await runBackupTarget(SET, deps())).toBe(0)
    expect(readBackupTargetFile(dir)).toMatchObject({ SHADE_BACKUP_URL: 's3://voorbeeld-backups/shade', SHADE_BACKUP_S3_ACCESS_KEY_ID: 'key-id' })
    expect(readBackupTargetFile(dir)!.SHADE_BACKUP_S3_REGION).toBeUndefined()
    expect(out).not.toContain(expect.stringContaining('wins over the file'))
  })

  it('says why a file that cannot be used was not read, and replaces or removes it all the same', async () => {
    const { env } = admin()
    writeFileSync(backupTargetPath(dir), 'not json', { mode: 0o400 })
    // As readEnvFiles leaves it with backupTarget 'report': the file's problem remembered, the environment's values only.
    const broken = () => deps({ env: { ...env }, sources: resolveBackupTarget({ ...env }, null) }, { problem: 'backup-target.json in SHADE_SECRETS_DIR is not JSON' })
    expect(await runBackupTarget(['show'], broken())).toBe(1)
    expect(err).toEqual(['The file cannot be used: backup-target.json in SHADE_SECRETS_DIR is not JSON'])
    expect(await runBackupTarget(SET, broken())).toBe(0)
    expect(readBackupTargetFile(dir)).toMatchObject({ SHADE_BACKUP_URL: 's3://voorbeeld-backups/shade', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: SECRET })
    rmSync(backupTargetPath(dir), { force: true })
    writeFileSync(backupTargetPath(dir), 'not json', { mode: 0o400 })
    expect(await runBackupTarget(['clear'], broken())).toBe(0)
    expect(existsSync(backupTargetPath(dir))).toBe(false)
  })

  it('removes the file and audits that, saying whether the environment still sets a target', async () => {
    expect(await runBackupTarget(['clear'], deps())).toBe(0)
    expect(out).toEqual(['There is no backup target file: nothing to remove.'])
    expect(audits).toEqual([])
    writeBackupTargetFile(dir, { SHADE_BACKUP_URL: 's3://voorbeeld-backups', SHADE_BACKUP_S3_ACCESS_KEY_ID: 'id', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: SECRET })
    out.length = 0
    expect(await runBackupTarget(['clear'], deps())).toBe(0)
    expect(existsSync(backupTargetPath(dir))).toBe(false)
    expect(audits).toEqual([{ target: null, endpoint: null }])
    expect(out.at(-1)).toBe('Restart the admin and the worker: backups stop then.')
  })

  it('records the change before it saves anything, and saves nothing when the audit log cannot be written', async () => {
    const seen: boolean[] = []
    expect(await runBackupTarget(SET, deps(admin(), { audit: async () => {
      seen.push(existsSync(backupTargetPath(dir)))
    } }))).toBe(0)
    expect(seen).toEqual([false])
    const refused = { audit: async () => {
      throw new Error('connection refused')
    } }
    expect(await runBackupTarget([...SET.slice(0, 3), '--access-key-id', 'other-key-id'], deps(admin(), refused))).toBe(1)
    expect(err).toEqual(['The change could not be recorded in the audit log (connection refused), so nothing was saved. For recovery only, when the database is not up, --no-audit saves without it.'])
    expect(readBackupTargetFile(dir)).toMatchObject({ SHADE_BACKUP_S3_ACCESS_KEY_ID: 'key-id' })
    err.length = 0
    expect(await runBackupTarget(['clear'], deps(admin(), refused))).toBe(1)
    expect(existsSync(backupTargetPath(dir))).toBe(true)
    expect(err.join('\n')).not.toContain(SECRET)
  })

  it('saves and removes without the audit log only with --no-audit, warning that the change is not recorded', async () => {
    const refused = { audit: async () => {
      throw new Error('connection refused')
    } }
    expect(await runBackupTarget([...SET, '--no-audit'], deps(admin(), refused))).toBe(0)
    expect(readBackupTargetFile(dir)).toMatchObject({ SHADE_BACKUP_URL: 's3://voorbeeld-backups/shade' })
    expect(err).toEqual(['Warning: --no-audit: this change is not recorded in the audit log. Use it for recovery only, when the database is not up.'])
    expect(await runBackupTarget(['clear', '--no-audit'], deps(admin(), refused))).toBe(0)
    expect(existsSync(backupTargetPath(dir))).toBe(false)
    expect(audits).toEqual([])
  })

  it('records a save that fails after its change was recorded as failed, in a second row', async () => {
    rmSync(join(dir, 'backup'), { recursive: true })
    expect(await runBackupTarget(SET, deps())).toBe(1)
    expect(audits).toEqual([
      { target: 's3://voorbeeld-backups/shade', endpoint: 'http://minio:9000' },
      { target: 's3://voorbeeld-backups/shade', endpoint: 'http://minio:9000', failed: true }
    ])
  })

  it('refuses in the public container and without a secrets folder', async () => {
    expect(await runBackupTarget(SET, deps(admin({ SHADE_API_ROLE: 'public' })))).toBe(1)
    expect(err.at(-1)).toContain('run this in the admin container')
    expect(await runBackupTarget(SET, deps(admin({ SHADE_SECRETS_DIR: '' })))).toBe(1)
    expect(err.at(-1)).toContain('SHADE_SECRETS_DIR is not set')
    expect(await runBackupTarget(SET, deps(admin(), { secret: async () => '  ' }))).toBe(1)
    expect(err.at(-1)).toBe('The secret access key is empty')
  })
})

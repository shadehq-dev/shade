import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { loadConfig, loadRestoreConfig, readBackupKey } from '../src/config.ts'
import { refusal } from './testing/config.ts'

const key = randomBytes(32).toString('base64')
const BASE = { DATABASE_URL: 'postgres://shade:shade@localhost:5432/shade', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:secret@redis:6379' }
const BACKUPS = { ...BASE, SHADE_BACKUP_URL: 's3://voorbeeld-backups/shade/prod', SHADE_BACKUP_KEY: key, SHADE_BACKUP_S3_ACCESS_KEY_ID: 'id', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'secret' }

describe('the settings of backups (decision 0007 point 9)', () => {
  it('are off until SHADE_BACKUP_URL is set', () => {
    expect(loadConfig(BASE).backups).toBeNull()
  })

  it('give the bucket, its prefix, the key as bytes and the defaults: daily at 03:00, 7 daily, 4 weekly and 6 monthly', () => {
    const { backups } = loadConfig({ ...BACKUPS, SHADE_BACKUP_S3_ENDPOINT: 'https://s3.nl-ams.scw.cloud', SHADE_BACKUP_S3_REGION: 'nl-ams' })
    expect(backups).toMatchObject({ bucket: 'voorbeeld-backups', prefix: 'shade/prod', region: 'nl-ams', endpoint: 'https://s3.nl-ams.scw.cloud', cron: '0 3 * * *', timeZone: undefined, keep: { daily: 7, weekly: 4, monthly: 6 }, pgDump: 'pg_dump', forcePathStyle: false })
    expect(backups!.key).toEqual(Buffer.from(key, 'base64'))
    expect(loadConfig({ ...BACKUPS, SHADE_BACKUP_URL: 's3://voorbeeld-backups' }).backups).toMatchObject({ bucket: 'voorbeeld-backups', prefix: '' })
    expect(loadConfig({ ...BACKUPS, SHADE_BACKUP_CRON: '30 2 * * 1', SHADE_BACKUP_TIME_ZONE: 'Europe/Amsterdam', SHADE_BACKUP_KEEP_DAILY: '14' }).backups).toMatchObject({ cron: '30 2 * * 1', timeZone: 'Europe/Amsterdam', keep: { daily: 14, weekly: 4, monthly: 6 } })
  })

  it('refuse a target that is not a bucket, a missing or wrong key, missing bucket keys, and a cron or time zone that is not one', () => {
    expect(refusal({ ...BACKUPS, SHADE_BACKUP_URL: 'https://example.org/bucket' })).toEqual(['[config] SHADE_BACKUP_URL: SHADE_BACKUP_URL is s3://<bucket> or s3://<bucket>/<prefix>'])
    expect(refusal({ ...BACKUPS, SHADE_BACKUP_KEY: '' })[0]).toContain('SHADE_BACKUP_KEY is required with SHADE_BACKUP_URL')
    const wrong = refusal({ ...BACKUPS, SHADE_BACKUP_KEY: 'not-a-key-but-secret-looking' })
    expect(wrong[0]).toContain('32 random bytes in base64')
    expect(wrong.join()).not.toContain('secret-looking')
    expect(refusal({ ...BACKUPS, SHADE_BACKUP_S3_SECRET_ACCESS_KEY: '' })).toEqual(['[config] SHADE_BACKUP_S3_SECRET_ACCESS_KEY: SHADE_BACKUP_S3_SECRET_ACCESS_KEY is required with SHADE_BACKUP_URL'])
    expect(refusal({ ...BACKUPS, SHADE_BACKUP_CRON: 'every night' })[0]).toContain('SHADE_BACKUP_CRON')
    expect(refusal({ ...BACKUPS, SHADE_BACKUP_TIME_ZONE: 'Mars/Olympus' })[0]).toContain('SHADE_BACKUP_TIME_ZONE')
    expect(refusal({ ...BACKUPS, SHADE_BACKUP_KEEP_DAILY: '0' })[0]).toContain('SHADE_BACKUP_KEEP_DAILY')
  })

  it('give the rehearsal its scratch database and the backup before migrations by default, and refuse a scratch database that is the one in use', () => {
    expect(loadConfig(BACKUPS).backups).toMatchObject({ rehearsalDatabaseUrl: undefined, beforeMigrate: true, pgRestore: 'pg_restore' })
    const scratch = 'postgres://rehearsal:secret@postgres-rehearsal:5432/rehearsal'
    expect(loadConfig({ ...BACKUPS, SHADE_BACKUP_REHEARSAL_DATABASE_URL: scratch, SHADE_BACKUP_BEFORE_MIGRATE: 'false' }).backups).toMatchObject({ rehearsalDatabaseUrl: scratch, beforeMigrate: false })
    // The same server with another database is fine; the same database is not, whatever the user or password.
    expect(loadConfig({ ...BACKUPS, SHADE_BACKUP_REHEARSAL_DATABASE_URL: 'postgres://shade:shade@localhost:5432/rehearsal' }).backups!.rehearsalDatabaseUrl).toBeDefined()
    expect(refusal({ ...BACKUPS, SHADE_BACKUP_REHEARSAL_DATABASE_URL: 'postgres://other:secret@LOCALHOST/shade' })[0]).toContain('is the instance\'s own database')
    expect(refusal({ ...BACKUPS, SHADE_BACKUP_REHEARSAL_DATABASE_URL: 'mysql://x/y' })[0]).toContain('is not a Postgres address')
    // Without a backup target it is ignored: the deployment template always sets it.
    expect(loadConfig({ ...BASE, SHADE_BACKUP_REHEARSAL_DATABASE_URL: scratch }).backups).toBeNull()
  })

  it('refuse a key without a target: it would never be used', () => {
    expect(refusal({ ...BASE, SHADE_BACKUP_KEY: key })[0]).toContain('SHADE_BACKUP_KEY is set without SHADE_BACKUP_URL')
  })

  it('refuse an endpoint that ends in the bucket, as R2 shows its S3 address: the bucket would be named twice', () => {
    const endpoint = 'https://0123abcd.eu.r2.cloudflarestorage.com'
    const message = '[config] SHADE_BACKUP_S3_ENDPOINT: SHADE_BACKUP_S3_ENDPOINT ends in the bucket that SHADE_BACKUP_URL names: remove /voorbeeld-backups from the endpoint'
    expect(refusal({ ...BACKUPS, SHADE_BACKUP_S3_ENDPOINT: `${endpoint}/voorbeeld-backups` })).toEqual([message])
    expect(refusal({ ...BACKUPS, SHADE_BACKUP_S3_ENDPOINT: `${endpoint}/voorbeeld-backups/` })).toEqual([message])
    // A path of the service's own, or another bucket's name, is left alone.
    expect(loadConfig({ ...BACKUPS, SHADE_BACKUP_S3_ENDPOINT: `${endpoint}/s3` }).backups).toMatchObject({ endpoint: `${endpoint}/s3` })
    expect(loadConfig({ ...BACKUPS, SHADE_BACKUP_S3_ENDPOINT: `${endpoint}/other-bucket` }).backups).not.toBeNull()
  })
})

describe('the backup key for the restore command (decision 0007 point 10.7)', () => {
  it('is read by config.ts alone: with --from only the key is needed, so a key without a bucket is not refused there', () => {
    expect(readBackupKey({ ...BASE, SHADE_BACKUP_KEY: key })).toBe(key)
    expect(readBackupKey({ ...BASE, SHADE_BACKUP_KEY: ` ${key}\n` })).toBe(key)
    expect(readBackupKey(BASE)).toBeNull()
    expect(readBackupKey({ ...BASE, SHADE_BACKUP_KEY: '' })).toBeNull()
    // The API refuses a key without SHADE_BACKUP_URL; the restore command's config leaves it to readBackupKey.
    expect(refusal({ ...BASE, SHADE_BACKUP_KEY: key })[0]).toContain('SHADE_BACKUP_KEY is set without SHADE_BACKUP_URL')
    expect(loadRestoreConfig({ ...BASE, SHADE_BACKUP_KEY: key }).backups).toBeNull()
    // With a bucket it is the API's config, key and all.
    expect(loadRestoreConfig(BACKUPS).backups!.key).toEqual(Buffer.from(key, 'base64'))
  })
})

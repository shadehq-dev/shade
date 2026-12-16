import { afterEach, describe, expect, it } from 'vitest'
import { createVault, generateModuleKeys, signModuleFile } from '@shadestack/core/services'
import { setReleaseKeysForTesting } from '@shadestack/core/testing'
import { BACKUP_TARGET_NAMES, type BackupTargetName, type BackupTargetOrigin, type BackupTargetSource } from '../../src/backup-target.ts'
import { backupKeyCheck, backupTargetCheck, catalogueCheck, databaseRoleCheck, envCheck, freshInstanceCheck, keptCopyCheck, lastUpgradeCheck, migrationsCheck, outsideRouteCheck, redisCheck, runDoctor, sealedValuesCheck, secretsCheck, trustProxyCheck, urlPasswordsCheck, type DoctorDeps } from '../../src/console/doctor.ts'

/* `node console/doctor.mjs [--json]`: one report on what an instance needs to run (decision 0007 point 13). */

const SECRET = 'the current app secret of at least 32 characters'
const OLD = 'the previous app secret of at least 32 characters'
const BACKUP_KEY = Buffer.alloc(32, 7).toString('base64')
const ENV = {
  DATABASE_URL: 'postgres://shade_app:shade_app@localhost:5432/shade',
  REDIS_URL: 'redis://:shade@localhost:6379',
  APP_SECRET: SECRET
}
const PURPOSE = 'shade:plugin-settings'
const sealWith = (secret: string, count: number) => Array.from({ length: count }, (_, i) => createVault(secret, PURPOSE).seal(`value ${i}`))

describe('the secrets check (decision 0004 point 17)', () => {
  const DIR = { ...ENV, SHADE_SECRETS_DIR: '/app/secrets' }

  it('says nothing is generated without SHADE_SECRETS_DIR', () => {
    expect(secretsCheck(ENV, [])).toMatchObject({ status: 'ok', message: expect.stringContaining('SHADE_SECRETS_DIR is not set') })
  })

  it('names which secrets were generated and which set, and asks for a copy of a generated backup key', () => {
    const result = secretsCheck(DIR, [{ name: 'SHADE_BACKUP_KEY', origin: 'generated' }, { name: 'REDIS_PASSWORD', origin: 'generated' }])
    expect(result.status).toBe('ok')
    expect(result.message).toContain('Generated on the first start, kept in SHADE_SECRETS_DIR: SHADE_BACKUP_KEY, REDIS_PASSWORD.')
    expect(result.message).toContain('Keep a copy of APP_SECRET and SHADE_BACKUP_KEY apart from this server')
    expect(secretsCheck(DIR, [{ name: 'SHADE_BACKUP_KEY', origin: 'set' }]).message).not.toContain('Keep a copy')
    expect(secretsCheck(DIR, [{ name: 'APP_SECRET', origin: 'generated' }]).message).toContain('Keep a copy of APP_SECRET')
  })

  it('warns for secrets that come from the plain environment while SHADE_SECRETS_DIR holds the generated ones', () => {
    // The database passwords, the backup key, APP_SECRET and the Redis password are the environment's here; an SMTP
    // password is not an environment variable (it is sealed in the database), so it never appears.
    const result = secretsCheck(DIR, [{ name: 'APP_SECRET', origin: 'set' }, { name: 'SHADE_DB_PASSWORD', origin: 'set' }, { name: 'SHADE_BACKUP_KEY', origin: 'generated' }, { name: 'REDIS_PASSWORD', origin: 'generated' }])
    expect(result.status).toBe('warning')
    expect(result.message).toContain('APP_SECRET, SHADE_DB_PASSWORD come from the environment, not from SHADE_SECRETS_DIR')
    expect(result.message).toContain('docker inspect')
    expect(result.message).toContain('Set in the environment: APP_SECRET, SHADE_DB_PASSWORD.')
    expect(result.message).not.toContain('SMTP')
    // All of them in the files: no warning.
    expect(secretsCheck(DIR, [{ name: 'APP_SECRET', origin: 'generated' }]).status).toBe('ok')
  })

  it('warns until the owner confirmed a kept copy of APP_SECRET and the backup key, as they are now', () => {
    const upgrade = { roleProblems: [], noRowSecurity: [], narrowViews: [], pendingCore: [], lastUpgrade: null }
    expect(keptCopyCheck({ ...upgrade, keptCopy: { known: true, confirmed: false, confirmedAt: null } })).toMatchObject({ name: 'kept-copy', status: 'warning', message: expect.stringMatching(/^Not confirmed: .*POST \/api\/backups\/kept-copy/) })
    expect(keptCopyCheck(upgrade)).toMatchObject({ status: 'warning' })
    expect(keptCopyCheck({ ...upgrade, keptCopy: { known: true, confirmed: true, confirmedAt: '2026-11-21T10:00:00.000Z' } })).toMatchObject({ status: 'ok' })
    // The public container holds no backup key: it cannot tell, and says where to look.
    const unknown = { ...upgrade, keptCopy: { known: false, confirmed: false, confirmedAt: null } }
    expect(keptCopyCheck(unknown, 'public')).toMatchObject({ status: 'ok', message: expect.stringContaining('run the doctor in the admin container') })
    // Where it already runs in the admin (or any other role), it does not send you there.
    for (const role of ['admin', 'worker', 'all', undefined]) expect(keptCopyCheck(unknown, role).message, String(role)).not.toContain('admin container')
    expect(keptCopyCheck(new Error('no database'))).toMatchObject({ status: 'warning', message: expect.stringContaining('no database') })
  })

  it('warns for a secret not generated yet', () => {
    expect(secretsCheck(DIR, [{ name: 'APP_SECRET', origin: 'missing' }])).toMatchObject({ status: 'warning', message: expect.stringContaining('Not generated yet: APP_SECRET.') })
  })
})

describe('the env check', () => {
  it('passes the environment the API starts with', () => {
    expect(envCheck(ENV)).toEqual({ name: 'env', status: 'ok', message: 'The environment is valid: the API starts with it.' })
  })

  it('fails with every problem the API refuses to start for, by variable', () => {
    const check = envCheck({ ...ENV, REDIS_URL: '', APP_SECRET: 'short' })
    expect(check.status).toBe('failed')
    expect(check.message).toContain('REDIS_URL: REDIS_URL is required')
    expect(check.message).toContain('APP_SECRET: APP_SECRET must be at least 32 characters')
  })

  it('never repeats what follows the host of REDIS_URL, where a password with an @ and a / in it ends up', () => {
    // The password `pw@host/leak`, unencoded: the address reads `leak@redis:6379` as the database.
    const check = envCheck({ ...ENV, REDIS_URL: 'redis://:pw@host/leak@redis:6379' })
    expect(check.status).toBe('failed')
    expect(check.message).not.toContain('leak')
  })

  it('fails a backup endpoint that ends in the bucket, saying what to remove', () => {
    const check = envCheck({ ...ENV, SHADE_BACKUP_URL: 's3://voorbeeld-backups/shade', SHADE_BACKUP_KEY: BACKUP_KEY, SHADE_BACKUP_S3_ACCESS_KEY_ID: 'id', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'secret', SHADE_BACKUP_S3_ENDPOINT: 'https://0123abcd.eu.r2.cloudflarestorage.com/voorbeeld-backups' })
    expect(check.status).toBe('failed')
    expect(check.message).toContain('remove /voorbeeld-backups from the endpoint')
  })
})

describe('the url-passwords check', () => {
  it('passes passwords a URL holds as they are, or percent-encoded', () => {
    for (const DATABASE_URL of [
      'postgres://shade:shade@localhost:5432/shade',
      'postgres://shade:p%40ss%2Fw%3Ard%25@localhost:5432/shade',
      'postgres://shade:Abc-._~!$&\'()*+,;=@localhost:5432/shade',
      'postgres://localhost:5432/shade',
      'postgres://shade@localhost:5432/shade'
    ]) expect(urlPasswordsCheck({ ...ENV, DATABASE_URL }), DATABASE_URL).toMatchObject({ name: 'url-passwords', status: 'ok' })
  })

  it('fails for a password a URL cannot hold as it is, naming the variable and never the password', () => {
    for (const password of ['p@ss', 'a/b', 'a#b', 'a?b', '50%off', 'a b', 'a:b', '%E0%A4']) {
      const check = urlPasswordsCheck({ ...ENV, REDIS_URL: `redis://:${password}@redis:6379` })
      expect(check.status, password).toBe('failed')
      expect(check.message, password).toMatch(/^REDIS_URL: /)
      expect(check.message, password).not.toContain(password)
    }
  })

  it('checks every connection URL the API reads, and names each wrong one', () => {
    const check = urlPasswordsCheck({
      ...ENV,
      DATABASE_URL: 'postgres://shade:sec#ret@localhost:5432/shade',
      SHADE_BACKUP_REHEARSAL_DATABASE_URL: 'postgres://shade:sec/ret@rehearsal:5432/shade',
      SOMETHING_ELSE_URL: 'postgres://shade:sec#ret@other:5432/shade'
    })
    expect(check.status).toBe('failed')
    expect(check.message).toMatch(/^DATABASE_URL, SHADE_BACKUP_REHEARSAL_DATABASE_URL: /)
    expect(check.message).not.toContain('sec#ret')
    expect(check.message).not.toContain('sec/ret')
  })
})

describe('the redis check', () => {
  it('passes when Redis answers', async () => {
    const pinged: string[] = []
    expect(await redisCheck(ENV, async url => void pinged.push(url))).toEqual({ name: 'redis', status: 'ok', message: 'Redis answered.' })
    expect(pinged).toEqual([ENV.REDIS_URL])
  })

  it('fails with why when it does not answer', async () => {
    const check = await redisCheck(ENV, async () => {
      throw new Error('Cannot reach Redis at redis://:***@localhost:6379: no answer within 3 s.')
    })
    expect(check).toEqual({ name: 'redis', status: 'failed', message: 'Cannot reach Redis at redis://:***@localhost:6379: no answer within 3 s.' })
  })

  it('fails without trying when REDIS_URL is not usable', async () => {
    let pinged = false
    const check = await redisCheck({ ...ENV, REDIS_URL: 'redis://localhost:6379' }, async () => {
      pinged = true
    })
    expect(check.status).toBe('failed')
    expect(check.message).toContain('REDIS_URL')
    expect(pinged).toBe(false)
  })
})

describe('the sealed-values check', () => {
  it('passes when nothing sealed is stored yet', async () => {
    expect(await sealedValuesCheck(ENV, async () => [])).toEqual({ name: 'sealed-values', status: 'ok', message: 'No sealed values are stored yet: nothing to open.' })
  })

  it('passes when APP_SECRET opens every value tried, and says how many', async () => {
    expect(await sealedValuesCheck(ENV, async () => sealWith(SECRET, 3))).toEqual({ name: 'sealed-values', status: 'ok', message: 'APP_SECRET opened 3 of 3 sealed values tried.' })
  })

  it('counts what APP_SECRET_PREVIOUS opens apart, and says to run rotate-secrets', async () => {
    const check = await sealedValuesCheck({ ...ENV, APP_SECRET_PREVIOUS: OLD }, async () => [...sealWith(SECRET, 2), ...sealWith(OLD, 1)])
    expect(check.status).toBe('ok')
    expect(check.message).toBe('Opened 3 of 3 sealed values tried: 2 with APP_SECRET, 1 with APP_SECRET_PREVIOUS. Run rotate-secrets to seal them all with APP_SECRET.')
  })

  it('fails when a value opens with neither, saying how many of how many', async () => {
    const check = await sealedValuesCheck(ENV, async () => [...sealWith(SECRET, 2), ...sealWith(OLD, 1)])
    expect(check.status).toBe('failed')
    expect(check.message).toMatch(/^1 of 3 sealed values tried open with neither APP_SECRET nor APP_SECRET_PREVIOUS/)
    expect(check.message).not.toContain(SECRET)
  })

  it('fails with why when the stored values cannot be read', async () => {
    const check = await sealedValuesCheck(ENV, async () => {
      throw new Error('Cannot reach the database at postgres://shade:***@localhost:5432/shade: connect ECONNREFUSED')
    })
    expect(check).toEqual({ name: 'sealed-values', status: 'failed', message: 'Cannot reach the database at postgres://shade:***@localhost:5432/shade: connect ECONNREFUSED' })
  })

  it('fails without reading when APP_SECRET or APP_SECRET_PREVIOUS is not usable', async () => {
    let read = false
    const sample = async () => {
      read = true
      return []
    }
    expect((await sealedValuesCheck({ ...ENV, APP_SECRET: 'short' }, sample)).status).toBe('failed')
    expect((await sealedValuesCheck({ ...ENV, APP_SECRET_PREVIOUS: 'short' }, sample)).status).toBe('failed')
    expect(read).toBe(false)
  })
})

describe('the backup-key check', () => {
  it('warns while backups are off', () => {
    expect(backupKeyCheck(ENV)).toMatchObject({ name: 'backup-key', status: 'warning' })
    expect(backupKeyCheck(ENV).message).toContain('SHADE_BACKUP_URL')
  })

  it('passes when backups are on with a key', () => {
    expect(backupKeyCheck({ ...ENV, SHADE_BACKUP_URL: 's3://bucket', SHADE_BACKUP_KEY: BACKUP_KEY })).toMatchObject({ name: 'backup-key', status: 'ok' })
  })

  it('fails when backups are on without a usable key, never repeating it', () => {
    expect(backupKeyCheck({ ...ENV, SHADE_BACKUP_URL: 's3://bucket' })).toMatchObject({ status: 'failed' })
    const wrong = backupKeyCheck({ ...ENV, SHADE_BACKUP_URL: 's3://bucket', SHADE_BACKUP_KEY: 'not-a-key-of-32-bytes' })
    expect(wrong.status).toBe('failed')
    expect(wrong.message).not.toContain('not-a-key')
  })
})

describe('the backup-target check', () => {
  const ON = { ...ENV, SHADE_SECRETS_DIR: '/app/secrets', SHADE_BACKUP_URL: 's3://bucket/shade', SHADE_BACKUP_S3_ACCESS_KEY_ID: 'id', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'the-secret-key' }
  const from = (origins: Partial<Record<BackupTargetName, BackupTargetOrigin>>): BackupTargetSource[] => BACKUP_TARGET_NAMES.map(name => ({ name, origin: origins[name] ?? 'unset' }))

  it('says the target comes from the file, the environment, or both, by variable and never with a key', () => {
    const file = backupTargetCheck(ON, from({ SHADE_BACKUP_URL: 'file', SHADE_BACKUP_S3_ACCESS_KEY_ID: 'file', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'file' }))
    expect(file).toEqual({ name: 'backup-target', status: 'ok', message: `Backups go to s3://bucket/shade; from the backup-target command's file: SHADE_BACKUP_URL, SHADE_BACKUP_S3_ACCESS_KEY_ID, SHADE_BACKUP_S3_SECRET_ACCESS_KEY.` })
    const both = backupTargetCheck(ON, from({ SHADE_BACKUP_URL: 'file', SHADE_BACKUP_S3_ACCESS_KEY_ID: 'environment', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'environment' }))
    expect(both.message).toContain('set in the environment, which wins over the file: SHADE_BACKUP_S3_ACCESS_KEY_ID, SHADE_BACKUP_S3_SECRET_ACCESS_KEY')
    expect(backupTargetCheck(ON).message).toBe('Backups go to s3://bucket/shade; set in the environment: SHADE_BACKUP_URL, SHADE_BACKUP_S3_ACCESS_KEY_ID, SHADE_BACKUP_S3_SECRET_ACCESS_KEY.')
    for (const each of [file, both]) expect(each.message).not.toContain('the-secret-key')
  })

  it('tells how to set a target when there is none, and that the public role reads none', () => {
    expect(backupTargetCheck(ENV)).toMatchObject({ status: 'ok', message: expect.stringContaining('node console/backup-target.mjs set') })
    expect(backupTargetCheck({ ...ON, SHADE_API_ROLE: 'public' }).message).toContain('the public role reads no backup settings')
    expect(backupKeyCheck({ ...ENV, SHADE_API_ROLE: 'public' })).toMatchObject({ status: 'ok', message: expect.stringContaining('the public role reads no backup settings') })
  })

  it('fails with why when the backup target file cannot be used', () => {
    const problem = 'backup-target.json in SHADE_SECRETS_DIR is not JSON: set the target again with node console/backup-target.mjs set, or remove it with clear'
    expect(backupTargetCheck(ENV, [], problem)).toEqual({ name: 'backup-target', status: 'failed', message: problem })
    expect(backupTargetCheck({ ...ENV, SHADE_API_ROLE: 'public' }, [], problem).status).toBe('ok')
  })
})

describe('the migrations and last-upgrade checks', () => {
  const upgraded = { shadeTo: '0.1.0', ranAt: new Date('2026-11-20T09:30:00Z'), ranBy: 'admin@web-1' }

  it('passes when core\'s migrations are applied, and tells the last upgrade', () => {
    const state = { roleProblems: [], noRowSecurity: [], narrowViews: [], pendingCore: [], lastUpgrade: upgraded }
    expect(migrationsCheck(state)).toEqual({ name: 'migrations', status: 'ok', message: 'Core\'s migrations are applied.' })
    expect(lastUpgradeCheck(state)).toEqual({ name: 'last-upgrade', status: 'ok', message: 'SHADE 0.1.0, recorded 2026-11-20T09:30:00.000Z by admin@web-1.' })
  })

  it('fails with the pending migrations and how to apply them', () => {
    const check = migrationsCheck({ roleProblems: [], noRowSecurity: [], narrowViews: [], pendingCore: ['0003_orders', '0004_refunds'], lastUpgrade: upgraded })
    expect(check.status).toBe('failed')
    expect(check.message).toMatch(/^2 of core's migrations are pending \(0003_orders, 0004_refunds\)\. /)
    expect(check.message).toContain('node console/migrate.mjs')
    expect(migrationsCheck({ roleProblems: [], noRowSecurity: [], narrowViews: [], pendingCore: ['0003_orders'], lastUpgrade: null }).message).toMatch(/^1 of core's migrations is pending/)
  })

  it('fails for a running role row-level security would not apply to, with the fix', () => {
    expect(databaseRoleCheck({ roleProblems: [], noRowSecurity: [], narrowViews: [], pendingCore: [], lastUpgrade: null }).status).toBe('ok')
    const check = databaseRoleCheck({ roleProblems: ['"shade" is a superuser'], noRowSecurity: [], narrowViews: [], pendingCore: [], lastUpgrade: null })
    expect(check.status).toBe('failed')
    expect(check.message).toContain('"shade" is a superuser')
    expect(check.message).toContain('DATABASE_OWNER_URL')
    expect(databaseRoleCheck(new Error('connect ECONNREFUSED 127.0.0.1:5432')).status).toBe('warning')
  })

  it('says when no upgrade is recorded yet, and why neither was read', () => {
    expect(lastUpgradeCheck({ roleProblems: [], noRowSecurity: [], narrowViews: [], pendingCore: [], lastUpgrade: null })).toMatchObject({ status: 'ok', message: expect.stringMatching(/^No upgrade recorded yet/) })
    const unread = new Error('connect ECONNREFUSED 127.0.0.1:5432')
    expect(migrationsCheck(unread)).toEqual({ name: 'migrations', status: 'failed', message: 'connect ECONNREFUSED 127.0.0.1:5432' })
    expect(lastUpgradeCheck(unread)).toMatchObject({ status: 'warning' })
  })
})

describe('the account route check', () => {
  const PUBLIC = { SHADE_API_URL: 'https://shade.example.org/' }
  const asked = (status: number) => {
    const urls: string[] = []
    return { urls, ask: async (url: string) => (urls.push(url), { status, allowsMethods: status === 204 }) }
  }

  it('passes when the account API answers on the public address', async () => {
    const { ask, urls } = asked(204)
    expect(await outsideRouteCheck(PUBLIC, ask)).toMatchObject({ name: 'account-route', status: 'ok', message: '/api/v1/account answers on https://shade.example.org.' })
    expect(urls).toEqual(['https://shade.example.org/api/v1/account/session'])
  })

  it('asks the address visitors use: SHADE_ACCOUNT_URL before SHADE_API_URL', async () => {
    const { ask, urls } = asked(204)
    await outsideRouteCheck({ ...PUBLIC, SHADE_ACCOUNT_URL: 'https://www.example.org' }, ask)
    expect(urls).toEqual(['https://www.example.org/api/v1/account/session'])
  })

  it('fails on 404, naming the proxy', async () => {
    expect(await outsideRouteCheck(PUBLIC, asked(404).ask)).toMatchObject({ status: 'failed', message: expect.stringMatching(/answers 404: the proxy sends \/api\/v1\/account to the admin container.* or strips the prefix/) })
  })

  it('warns on an answer that is not what the account API sends: a redirect, an access gate, a 204 without the methods', async () => {
    for (const status of [301, 403]) {
      expect(await outsideRouteCheck(PUBLIC, asked(status).ask), String(status)).toMatchObject({ status: 'warning', message: `https://shade.example.org/api/v1/account/session answered ${status}, not as SHADE's account API does (a redirect, an access gate or another server).` })
    }
    expect(await outsideRouteCheck(PUBLIC, async () => ({ status: 204, allowsMethods: false }))).toMatchObject({ status: 'warning', message: expect.stringContaining('answered 204') })
  })

  it('warns when the answer is a server error, or nothing answers', async () => {
    expect(await outsideRouteCheck(PUBLIC, asked(503).ask)).toMatchObject({ status: 'warning', message: expect.stringContaining('answers 503') })
    const unreachable = await outsideRouteCheck(PUBLIC, async () => {
      throw new Error('The operation was aborted due to timeout')
    })
    expect(unreachable).toMatchObject({ status: 'warning', message: expect.stringContaining('Could not reach https://shade.example.org/api/v1/account/session: The operation was aborted due to timeout') })
  })

  it('is skipped, with a note, without an address or on a local one', async () => {
    const { ask, urls } = asked(404)
    expect(await outsideRouteCheck({}, ask)).toMatchObject({ status: 'ok', message: 'Not tried: no usable address in SHADE_ACCOUNT_URL or SHADE_API_URL.' })
    for (const url of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000', 'http://shade.localhost']) {
      expect(await outsideRouteCheck({ SHADE_API_URL: url }, ask), url).toMatchObject({ status: 'ok', message: expect.stringContaining('Not tried') })
    }
    expect(urls).toEqual([])
  })
})

describe('the doctor command', () => {
  function deps(overrides: Partial<DoctorDeps> = {}) {
    const out: string[] = []
    const real: DoctorDeps = {
      env: { ...ENV, DATABASE_BACKUP_URL: 'postgres://shade_backup:shade_backup@localhost:5432/shade', SHADE_BACKUP_URL: 's3://bucket', SHADE_BACKUP_KEY: BACKUP_KEY, SHADE_BACKUP_S3_ACCESS_KEY_ID: 'id', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'key' },
      pingRedis: async () => {},
      sampleSealed: async () => sealWith(SECRET, 2),
      databaseState: async () => ({ roleProblems: [], noRowSecurity: [], narrowViews: [], pendingCore: [], lastUpgrade: { shadeTo: '0.1.0', ranAt: new Date('2026-11-20T09:30:00Z'), ranBy: 'admin@web-1' }, keptCopy: { known: true, confirmed: true, confirmedAt: '2026-11-21T10:00:00.000Z' } }),
      out: line => void out.push(line),
      ...overrides
    }
    return { real, out }
  }

  it('prints one line per check and exits with 0 when none failed', async () => {
    const run = deps()
    expect(await runDoctor([], run.real)).toBe(0)
    expect(run.out).toEqual([
      'ok       env: The environment is valid: the API starts with it.',
      'ok       secrets: SHADE_SECRETS_DIR is not set: every secret comes from the environment, and none is generated.',
      'ok       url-passwords: The passwords in DATABASE_URL, DATABASE_BACKUP_URL, REDIS_URL are URL-safe.',
      'ok       trust-proxy: SHADE_TRUST_PROXY_IDS is off: no router in front, so every request gets its own id.',
      'ok       redis: Redis answered.',
      'ok       sealed-values: APP_SECRET opened 2 of 2 sealed values tried.',
      'ok       backup-key: SHADE_BACKUP_KEY is set for the backups: give the admin and worker containers the same one.',
      'ok       backup-target: Backups go to s3://bucket; set in the environment: SHADE_BACKUP_URL, SHADE_BACKUP_S3_ACCESS_KEY_ID, SHADE_BACKUP_S3_SECRET_ACCESS_KEY.',
      'ok       fresh-instance: Not tried: this run has no database or Redis to ask.',
      'ok       database-role: DATABASE_URL\'s role owns no table, schema or database, is no superuser, has no BYPASSRLS and is a member of no role that has one of these.',
      'ok       row-security: Every table has row-level security on.',
      'ok       migrations: Core\'s migrations are applied.',
      'ok       last-upgrade: SHADE 0.1.0, recorded 2026-11-20T09:30:00.000Z by admin@web-1.',
      'ok       kept-copy: The owner confirmed on 2026-11-21T10:00:00.000Z that a copy of APP_SECRET and SHADE_BACKUP_KEY is kept apart from this server.',
      'ok       account-route: Not tried: no usable address in SHADE_ACCOUNT_URL or SHADE_API_URL.',
      'ok       catalogue: SHADE_MODULE_CATALOGUE is not set: no first-run step; a flavour install uses the project\'s default catalogue address.',
      'Every check passed.'
    ])
  })

  it('fails when the proxy sends the account API to the admin', async () => {
    const run = deps({ env: { ...ENV, SHADE_API_URL: 'https://www.example.org' }, askOutside: async () => ({ status: 404, allowsMethods: false }) })
    expect(await runDoctor([], run.real)).toBe(1)
    expect(run.out.find(line => line.includes(' account-route: '))).toMatch(/^failed {3}account-route: https:\/\/www\.example\.org\/api\/v1\/account\/session answers 404/)
  })

  it('exits with 0 on warnings alone, and 1 when a check failed', async () => {
    const warned = deps({ env: ENV })
    expect(await runDoctor([], warned.real)).toBe(0)
    expect(warned.out.at(-1)).toBe('No check failed; 1 warning.')
    const failed = deps({ pingRedis: async () => {
      throw new Error('no answer within 3 s')
    } })
    expect(await runDoctor([], failed.real)).toBe(1)
    expect(failed.out).toContain('failed   redis: no answer within 3 s')
    expect(failed.out.at(-1)).toBe('1 check failed.')
    const pending = deps({ databaseState: async () => ({ roleProblems: [], noRowSecurity: [], narrowViews: [], pendingCore: ['0042_new'], lastUpgrade: null }) })
    expect(await runDoctor([], pending.real)).toBe(1)
    expect(pending.out.find(line => line.includes(' migrations: '))).toMatch(/^failed {3}migrations: 1 of core's migrations is pending \(0042_new\)/)
  })

  it('prints { ok, checks } with --json, for Shade Desk', async () => {
    const run = deps({ env: ENV })
    expect(await runDoctor(['--json'], run.real)).toBe(0)
    expect(run.out).toHaveLength(1)
    const report = JSON.parse(run.out[0]!)
    expect(report.ok).toBe(true)
    expect(report.checks.map((check: { name: string, status: string }) => `${check.name} ${check.status}`)).toEqual(['env ok', 'secrets ok', 'url-passwords ok', 'trust-proxy ok', 'redis ok', 'sealed-values ok', 'backup-key warning', 'backup-target ok', 'fresh-instance ok', 'database-role ok', 'row-security ok', 'migrations ok', 'last-upgrade ok', 'kept-copy ok', 'account-route ok', 'catalogue ok'])
    expect(Object.keys(report.checks[0])).toEqual(['name', 'status', 'message'])
  })

  it('never prints a secret, even when a check\'s reason holds one', async () => {
    const run = deps({ pingRedis: async () => {
      throw new Error(`refused for shade and ${SECRET} and ${BACKUP_KEY}`)
    } })
    expect(await runDoctor(['--json'], run.real)).toBe(1)
    expect(run.out.join('\n')).not.toContain(SECRET)
    expect(run.out.join('\n')).not.toContain(BACKUP_KEY)
    expect(run.out.join('\n')).not.toMatch(/\bshade and/)
  })

  it('refuses anything else with the usage, before it checks anything', async () => {
    let pinged = false
    const run = deps({ pingRedis: async () => {
      pinged = true
    } })
    expect(await runDoctor(['--fix'], run.real)).toBe(1)
    expect(run.out).toEqual(['usage: doctor [--json] [--proxy <host:port>] [--host-clock synced|unsynced|unknown]'])
    expect(pinged).toBe(false)
  })

  it('adds the clock and the proxy\'s checks when `shade doctor` asks for them', async () => {
    const run = deps({
      env: { ...ENV, SHADE_API_URL: 'https://api.example.com' },
      proxyProbes: {
        certificate: async () => ({ authorized: true, validTo: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000) }),
        get: async () => ({ status: 200, body: '' }),
        plain: async () => { throw new Error('connect ECONNREFUSED') },
        now: () => new Date()
      }
    })
    expect(await runDoctor(['--json', '--proxy', 'caddy:8443', '--host-clock', 'unsynced'], run.real)).toBe(0)
    const report = JSON.parse(run.out[0]!)
    expect(report.checks.map((check: { name: string, status: string }) => `${check.name} ${check.status}`).slice(-5)).toEqual(['clock warning', 'proxy-certificates ok', 'proxy-domains ok', 'proxy-health ok', 'proxy-api ok'])
    expect(await runDoctor(['--proxy', 'caddy'], run.real)).toBe(1)
    expect(await runDoctor(['--host-clock', 'maybe'], run.real)).toBe(1)
  })
})

describe('the catalogue check (batch RS6c, audit E3)', () => {
  const main = generateModuleKeys()
  afterEach(() => setReleaseKeysForTesting(null))

  const signedIndex = () => signModuleFile({
    kind: 'index',
    sequence: 4,
    date: '2026-12-16',
    packages: [{ name: 'website', version: '1.2.0', sha256: '0'.repeat(64), shade: '*', signer: 'main' }],
    flavours: []
  }, main.privateKeyPem, 'main')

  it('is ok when no catalogue is set: a flavour install uses the default address', async () => {
    const never = async (): Promise<unknown> => {
      throw new Error('must not be called')
    }
    expect(await catalogueCheck({}, never)).toMatchObject({ name: 'catalogue', status: 'ok', message: expect.stringContaining('SHADE_MODULE_CATALOGUE is not set') })
  })

  it('reads a mirror folder’s signed index and reports its sequence and signer', async () => {
    setReleaseKeysForTesting([{ id: 'main', publicKey: main.publicKey, slot: 'main' }])
    const check = await catalogueCheck({ SHADE_MODULE_CATALOGUE: '/srv/mirror' }, async () => signedIndex())
    expect(check).toMatchObject({ name: 'catalogue', status: 'ok', message: expect.stringContaining('index sequence 4 of 2026-12-16, signed by "main"') })
  })

  it('fails when the index fails its signature, warns when the catalogue is unreachable', async () => {
    setReleaseKeysForTesting([{ id: 'main', publicKey: main.publicKey, slot: 'main' }])
    const stranger = generateModuleKeys()
    const forged = signModuleFile({ kind: 'index', sequence: 4, date: '2026-12-16', packages: [], flavours: [] }, stranger.privateKeyPem, 'main')
    expect((await catalogueCheck({ SHADE_MODULE_CATALOGUE: 'https://catalogue.example.test' }, async () => forged)).status).toBe('failed')
    const unreachable = async (): Promise<unknown> => {
      throw new Error('connect ECONNREFUSED')
    }
    expect((await catalogueCheck({ SHADE_MODULE_CATALOGUE: 'https://catalogue.example.test' }, unreachable)).status).toBe('warning')
  })
})

describe('the trust-proxy check', () => {
  it('is ok when the trust is on, or off without a router in front', () => {
    expect(trustProxyCheck({ SHADE_TRUST_PROXY_IDS: 'true', SHADE_API_URL: 'https://admin.example.com' })).toMatchObject({ name: 'trust-proxy', status: 'ok', message: expect.stringContaining('is on') })
    expect(trustProxyCheck({ SHADE_API_URL: 'http://localhost:3000' })).toMatchObject({ status: 'ok', message: expect.stringContaining('no router in front') })
    expect(trustProxyCheck({})).toMatchObject({ status: 'ok', message: expect.stringContaining('no router in front') })
  })

  it('warns when a public https address means a router sits in front but the trust is off', () => {
    const result = trustProxyCheck({ SHADE_API_URL: 'https://admin.example.com' })
    expect(result).toMatchObject({ name: 'trust-proxy', status: 'warning', message: expect.stringContaining('SHADE_TRUST_PROXY_IDS is off while SHADE_API_URL is a public https address') })
    expect(result.message).toContain('Set SHADE_TRUST_PROXY_IDS=true')
    // A local or http address is not a router in front.
    expect(trustProxyCheck({ SHADE_API_URL: 'https://localhost:4000' }).status).toBe('ok')
  })
})

describe('the fresh-instance check', () => {
  const now = 1_800_000_000_000
  const readers = (overrides: { hasOwner?: () => Promise<boolean>, heartbeat?: () => Promise<{ worker: string, at: number } | null> } = {}) => ({
    hasOwner: async () => true,
    heartbeat: async () => ({ worker: 'worker-1:1:abc', at: now - 10_000 }),
    now: () => now,
    ...overrides
  })

  it('is ok when an owner exists, a worker answers and a backup target is set', async () => {
    const result = await freshInstanceCheck({ SHADE_BACKUP_URL: 's3://bucket' }, readers())
    expect(result).toMatchObject({ name: 'fresh-instance', status: 'ok' })
    expect(result.message).toContain('An owner exists.')
    expect(result.message).toContain('Worker heartbeat 10 seconds ago, from worker-1:1:abc.')
  })

  it('warns on a fresh instance: no owner yet, and no backup target set', async () => {
    const result = await freshInstanceCheck({ SHADE_API_URL: 'https://admin.example.com' }, readers({ hasOwner: async () => false }))
    expect(result.status).toBe('warning')
    expect(result.message).toContain('No owner yet: this instance is fresh.')
    expect(result.message).toContain('https://admin.example.com/create-owner')
    expect(result.message).toContain('No backup target is set')
  })

  it('fails when no worker heartbeat answers, or it is stale', async () => {
    const none = await freshInstanceCheck({ SHADE_BACKUP_URL: 's3://bucket' }, readers({ heartbeat: async () => null }))
    expect(none.status).toBe('failed')
    expect(none.message).toContain('No worker heartbeat in Redis: background work is not running.')
    const stale = await freshInstanceCheck({ SHADE_BACKUP_URL: 's3://bucket' }, readers({ heartbeat: async () => ({ worker: 'worker-1:1:abc', at: now - 5 * 60_000 }) }))
    expect(stale.status).toBe('failed')
    expect(stale.message).toContain('300 seconds old')
  })

  it('warns, not fails, when the database or Redis cannot be read', async () => {
    const result = await freshInstanceCheck({ SHADE_BACKUP_URL: 's3://bucket' }, readers({
      hasOwner: async () => {
        throw new Error('connect ECONNREFUSED')
      },
      heartbeat: async () => {
        throw new Error('no answer within 3 s')
      }
    }))
    expect(result.status).toBe('warning')
    expect(result.message).toContain('The owner could not be read: connect ECONNREFUSED.')
    expect(result.message).toContain('The worker heartbeat could not be read: no answer within 3 s.')
  })

  it('says it was not tried when the run has no database or Redis to ask', async () => {
    expect((await freshInstanceCheck({}, {})).message).toContain('Not tried: this run has no database or Redis to ask.')
  })
})

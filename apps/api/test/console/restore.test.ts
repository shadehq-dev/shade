import { randomBytes } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { emptyDatabase, isDatabaseEmpty, runBackup, SYSTEM_ACTOR_ID, log, registerServicePortsFor, trace, type ServiceContext } from '@shadestack/core/services'
import { teamMembers } from '@shadestack/core/tables'
import { auditLog, maintenance, media, moduleFileData, writeTar } from '@shadestack/core/testing'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { instanceName, maintenanceAfterRestore, restoreDepsFor, runRestore, type RestoreDeps } from '../../src/console/restore.ts'
import { CACHES_CLEARED, cachesNotCleared } from '../../src/console/caches.ts'
import { tarFileTarget } from '../../src/console/tar-source.ts'
import { chunks, fakeTarget, rowsDump, rowsSink, stampedMigrations } from '../../../../shade/test/testing/backups.ts'

const BASE = { DATABASE_URL: 'postgres://shade:shade@localhost:5432/shade', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:secret@redis:6379', SHADE_API_URL: 'https://admin.example.org' }

describe('the restore command (decision 0007 point 9.6)', () => {
  let live: TestDatabase
  let other: TestDatabase
  const key = randomBytes(32)
  const config = loadConfig(BASE)
  const system = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'backups.run' } as const
  const context = (): ServiceContext => registerServicePortsFor({ db: live.db, log, trace, actor: system, via: 'cli' }, { rebuild: { request: () => {}, flush: async () => {} } })
  beforeEach(async () => {
    live = await createTestDatabase()
    other = await createTestDatabase()
    await live.owner.insert(teamMembers).values({ email: 'anna@example.org', name: 'Anna', role: 'admin' })
    await live.owner.insert(moduleFileData).values({ module: 'shop', key: 'a.pdf', contentType: 'application/pdf', size: 3, body: new Uint8Array([1, 2, 3]) })
  })
  afterEach(async () => {
    await live.drop()
    await other.drop()
  })

  async function backedUp() {
    const bucket = fakeTarget()
    const manifest = await runBackup(context(), {
      db: live.db, reader: live.owner, target: bucket.target, key, keep: { daily: 7, weekly: 4, monthly: 6 }, dump: () => rowsDump(live.owner), mediaDriver: 'local', media: () => chunks('tar bytes'), migrations: stampedMigrations, now: () => new Date('2026-11-11T03:00:00Z')
    })
    return { ...bucket, manifest }
  }

  /** The command's dependencies: restoring into `database`, and what it printed and asked. */
  function deps(bucket: Awaited<ReturnType<typeof backedUp>>, database: TestDatabase, answers: string[] = [], workerRunning: boolean | null = false, redisAnswers = true) {
    const out: string[] = []
    const cleared: boolean[] = []
    const asked: string[] = []
    const media: Buffer[] = []
    const real: RestoreDeps = {
      config: { ...config, STORAGE_DRIVER: 'local' },
      source: { target: bucket.target, key },
      open: () => database.owner,
      migrations: stampedMigrations,
      close: async () => {},
      restoreDatabase: rowsSink(database.owner),
      mediaBucket: null,
      secrets: { backupKey: 'BACKUPKEYVALUE', appSecret: 'APPSECRETVALUE' },
      fromFile: async file => ({ target: await tarFileTarget(file), key }),
      workerRunning: async () => workerRunning,
      switchMaintenanceOn: maintenanceAfterRestore,
      clearCaches: async () => {
        cleared.push(redisAnswers)
        return redisAnswers
      },
      extractMedia: async (stream) => {
        for await (const part of stream) media.push(Buffer.from(part))
      },
      ask: async (question) => {
        asked.push(question)
        return answers.shift() ?? ''
      },
      out: line => void out.push(line)
    }
    return { real, out, asked, media, cleared }
  }

  it('lists the backups and checks one, saying plainly what is wrong with one that was changed', async () => {
    const bucket = await backedUp()
    const run = deps(bucket, other)
    expect(await runRestore(['list'], run.real)).toBe(0)
    expect(run.out[0]).toMatch(/^backup-20261111T030000Z {2}2026-11-11T03:00:00.000Z {2}SHADE 0\.1\.0(?:-next\.\d+)? {2}schedule .*database\+media$/)
    expect(await runRestore(['check', bucket.manifest.id], run.real)).toBe(0)
    expect(run.out.at(-1)).toBe('backup-20261111T030000Z checks out: 2 parts, every hash, size and encrypted frame matched.')

    const part = `${bucket.manifest.id}/database.dump.enc`
    const changed = Buffer.from(bucket.objects.get(part)!)
    changed[changed.length - 30] = changed[changed.length - 30]! ^ 1
    bucket.objects.set(part, changed)
    expect(await runRestore(['check', bucket.manifest.id], run.real)).toBe(1)
    expect(run.out.at(-1)).toContain('does not check out: Part database.dump.enc of backup-20261111T030000Z does not match its manifest')
    expect(await runRestore(['frobnicate'], run.real)).toBe(1)
    expect(run.out.at(-1)).toContain('usage: restore')
    expect(await runRestore(['list', '--replace'], run.real)).toBe(1)
  })

  it('restores into an empty database, the media into the volume, and says the migrations and rows match', async () => {
    const bucket = await backedUp()
    await emptyDatabase({ db: other.owner })
    const run = deps(bucket, other)
    expect(await runRestore(['restore', bucket.manifest.id], run.real)).toBe(0)
    expect(run.out).toEqual(expect.arrayContaining([expect.stringMatching(/^Restored backup-20261111T030000Z: \d+ tables, the migrations and the sample of private files match the backup\.$/), expect.stringMatching(/^Remove SHADE_MAINTENANCE and start every container now/)]))
    expect(run.out.some(line => line.startsWith('Erasures of personal data made after this backup'))).toBe(true)
    expect(Buffer.concat(run.media).toString()).toBe('tar bytes')
    expect(run.asked).toEqual([])
    const rows = await other.owner.select().from(teamMembers)
    expect(rows.map(row => row.email)).toEqual(['anna@example.org'])
    // The instance starts closed (decision 0004 point 14.5): on in the restored database, audited as the restore.
    expect(await other.owner.select().from(maintenance)).toMatchObject([{ on: true, byName: 'system: restore' }])
    expect(run.out).toContain('Maintenance mode is on in the restored database: only admins can work until one switches it off (Settings, or node console/maintenance.mjs off).')
    // Nothing the modules cached from the database that was there before comes back.
    expect(run.cleared).toEqual([true])
    expect(run.out).toContain(CACHES_CLEARED)
  })

  it('says plainly when Redis could not be reached to clear the plugins\' cached values, and still restores', async () => {
    const bucket = await backedUp()
    await emptyDatabase({ db: other.owner })
    const run = deps(bucket, other, [], false, false)
    expect(await runRestore(['restore', bucket.manifest.id], run.real)).toBe(0)
    expect(run.out).toContain(cachesNotCleared('restore'))
    expect(cachesNotCleared('restore')).toMatch(/^Redis could not be reached, so the plugins' cached values were not cleared: .*before the restore\. Empty Redis/)
  })

  it('with --replace refuses while a worker wrote its heartbeat in the last two minutes, before it asks or empties anything', async () => {
    const bucket = await backedUp()
    const running = deps(bucket, other, ['admin.example.org'], true)
    expect(await runRestore(['restore', bucket.manifest.id, '--replace'], running.real)).toBe(1)
    expect(running.out.slice(-2)).toEqual(['A worker wrote its heartbeat in the last two minutes: the instance is running. Nothing was changed.', 'Set SHADE_MAINTENANCE=true on the admin and public containers, stop the worker, then restore.'])
    expect(running.asked).toEqual([])
    expect(await isDatabaseEmpty(other)).toBe(false)
    // Redis that cannot be asked: refused too, unless the operator says the worker is stopped.
    const unknown = deps(bucket, other, ['admin.example.org'], null)
    expect(await runRestore(['restore', bucket.manifest.id, '--replace'], unknown.real)).toBe(1)
    expect(unknown.out.slice(-2)).toEqual(['Redis could not be asked whether a worker runs. Nothing was changed.', 'Stop every worker, then restore again with --worker-stopped.'])
    expect(unknown.asked).toEqual([])
    expect(await isDatabaseEmpty(other)).toBe(false)
    const stopped = deps(bucket, other, ['admin.example.org'], null)
    expect(await runRestore(['restore', bucket.manifest.id, '--replace', '--worker-stopped'], stopped.real)).toBe(0)
    expect(stopped.out).toContain('Redis could not be asked whether a worker runs; going on, as --worker-stopped says every worker is stopped.')
    // A fresh heartbeat refuses whatever the flag says; the flag goes only with --replace.
    const still = deps(bucket, other, ['admin.example.org'], true)
    expect(await runRestore(['restore', bucket.manifest.id, '--replace', '--worker-stopped'], still.real)).toBe(1)
    expect(still.asked).toEqual([])
    const alone = deps(bucket, other, [], false)
    expect(await runRestore(['restore', bucket.manifest.id, '--worker-stopped'], alone.real)).toBe(1)
    expect(alone.out).toEqual([expect.stringContaining('usage: restore')])
  })

  it('refuses a database that is not empty, and with --replace asks for the instance\'s name before it empties anything', async () => {
    const bucket = await backedUp()
    const refused = deps(bucket, other)
    expect(await runRestore(['restore', bucket.manifest.id], refused.real)).toBe(1)
    expect(refused.out).toEqual(['The database is not empty. Nothing was changed.', 'Restore into an empty database, or add --replace to empty this one first (it asks for the instance\'s name).'])
    expect(await isDatabaseEmpty(other)).toBe(false)

    expect(instanceName(config)).toBe('admin.example.org')
    const wrong = deps(bucket, other, ['admin'])
    expect(await runRestore(['restore', bucket.manifest.id, '--replace'], wrong.real)).toBe(1)
    expect(wrong.asked[0]).toContain('Type admin.example.org to go on')
    expect(wrong.out.at(-1)).toBe('That is not the instance\'s name. Nothing was changed.')
    expect(wrong.media).toEqual([])
    expect(await isDatabaseEmpty(other)).toBe(false)
    // Nothing was restored, so nothing is cleared.
    expect([...refused.cleared, ...wrong.cleared]).toEqual([])
  })

  it('with --replace and the name typed back, empties the database, restores, and lists the erasures made after the backup', async () => {
    const bucket = await backedUp()
    // The database being replaced has moved on since the backup: a new member, and an erasure made after it.
    await other.owner.insert(teamMembers).values({ email: 'late@example.org', name: 'Late', role: 'editor' })
    await other.owner.insert(auditLog).values({ action: 'privacy.erase', targetType: 'person', summary: 'Deleted the personal data of a person on their request', actorName: 'Bob', via: 'admin', createdAt: new Date('2026-11-12T09:00:00Z') })
    const run = deps(bucket, other, ['admin.example.org'])
    expect(await runRestore(['restore', bucket.manifest.id, '--replace'], run.real)).toBe(0)
    expect((await other.owner.select().from(teamMembers)).map(row => row.email)).toEqual(['anna@example.org'])
    expect(run.out).toEqual(expect.arrayContaining([
      '1 erasure was made after this backup and are not in it. Do it again before the instance is used:',
      '  - 2026-11-12T09:00:00.000Z by Bob: Deleted the personal data of a person on their request'
    ]))
  })

  it('does not touch the database when the backup does not check out, even with --replace and the right name', async () => {
    const bucket = await backedUp()
    const part = `${bucket.manifest.id}/database.dump.enc`
    bucket.objects.set(part, bucket.objects.get(part)!.subarray(0, 40))
    const run = deps(bucket, other, ['admin.example.org'])
    expect(await runRestore(['restore', bucket.manifest.id, '--replace'], run.real)).toBe(1)
    expect(run.out.at(-1)).toContain('so nothing was changed')
    expect(run.asked).toEqual([])
    expect(await isDatabaseEmpty(other)).toBe(false)
    expect((await other.owner.execute(sql`select count(*)::int as count from team_members`))[0]!.count).toBe(0)
  })

  it('says so, with exit code 2, when what came back differs from the manifest', async () => {
    const bucket = await backedUp()
    await emptyDatabase({ db: other.owner })
    const run = deps(bucket, other)
    run.real.restoreDatabase = rowsSink(other.owner, (dump) => {
      dump.team_members = []
    })
    expect(await runRestore(['restore', bucket.manifest.id], run.real)).toBe(2)
    expect(run.out).toContain('  - The table team_members has 0 rows, the backup 1')
  })

  it('says which of the media keys an S3 backup recorded are missing from the bucket now, and only looks', async () => {
    await live.owner.insert(media).values({ filename: 'a.png', storageKey: 'media/2026/11/a.png', mime: 'image/png', size: 1, width: 1, height: 1, variants: [{ width: 1, height: 1, format: 'webp', storageKey: 'media/2026/11/a-1.webp', size: 1 }] })
    const bucket = fakeTarget()
    const manifest = await runBackup(context(), {
      db: live.db, reader: live.owner, target: bucket.target, key, keep: { daily: 7, weekly: 4, monthly: 6 }, dump: () => rowsDump(live.owner), mediaDriver: 's3', migrations: stampedMigrations, now: () => new Date('2026-11-11T03:00:00Z')
    })
    expect(manifest.parts.map(part => part.name)).toEqual(['database', 'mediaKeys'])
    expect(manifest.media).toEqual({ driver: 's3', keys: 2 })
    await emptyDatabase({ db: other.owner })
    const run = deps({ ...bucket, manifest }, other)
    let listed = ''
    run.real.mediaBucket = { list: async (prefix) => {
      listed = prefix
      return [{ key: 'media/2026/11/a.png' }]
    } }
    expect(await runRestore(['restore', manifest.id], run.real)).toBe(0)
    expect(listed).toBe('media/')
    expect(run.out).toEqual(expect.arrayContaining(['1 of the 2 media keys the backup recorded are not in the media bucket now (the bucket is the client\'s: look in its versions, or restore them from its own backup):', '  - media/2026/11/a-1.webp']))
  })

  it('lists and checks without the owner\'s address, which only opening and restoring the database read (the worker has none)', async () => {
    const bucket = await backedUp()
    expect(config.DATABASE_OWNER_URL).toBe('')
    const out: string[] = []
    const real = { ...restoreDepsFor(config, ''), source: { target: bucket.target, key }, out: (line: string) => out.push(line) }
    expect(await runRestore(['list'], real)).toBe(0)
    expect(out[0]).toMatch(/^backup-20261111T030000Z /)
    expect(await runRestore(['check', bucket.manifest.id], real)).toBe(0)
    expect(out.at(-1)).toContain('checks out')
    expect(() => real.open()).toThrow('DATABASE_OWNER_URL is not set')
  })

  describe('handover', () => {
    let folder: string
    beforeEach(async () => {
      folder = join(await mkdtemp(join(tmpdir(), 'handover-')), 'out')
    })
    afterEach(async () => {
      await rm(join(folder, '..'), { recursive: true, force: true })
    })

    it('copies the latest backup as it is, encrypted, with a README, and prints no secret', async () => {
      const bucket = await backedUp()
      const run = deps(bucket, other)
      expect(await runRestore(['handover', folder], run.real)).toBe(0)
      const id = bucket.manifest.id
      expect((await readdir(join(folder, id))).sort()).toEqual(['database.dump.enc', 'manifest.json.enc', 'media.tar.enc'])
      expect(Buffer.compare(await readFile(join(folder, id, 'database.dump.enc')), Buffer.from(bucket.objects.get(`${id}/database.dump.enc`)!))).toBe(0)
      const readme = await readFile(join(folder, 'README.md'), 'utf8')
      expect(readme).toContain(`node console/restore.mjs restore ${id}`)
      for (const text of [...run.out, readme]) expect(text).not.toMatch(/BACKUPKEYVALUE|APPSECRETVALUE/)
      expect(run.out.join('\n')).toContain('SHADE_BACKUP_KEY of this instance\'s admin and worker containers')
    })

    it('prints the key and APP_SECRET only with --show-secrets', async () => {
      const run = deps(await backedUp(), other)
      expect(await runRestore(['handover', folder, '--show-secrets'], run.real)).toBe(0)
      expect(run.out).toEqual(expect.arrayContaining(['SHADE_BACKUP_KEY=BACKUPKEYVALUE', 'APP_SECRET=APPSECRETVALUE']))
      expect(await runRestore(['list', '--show-secrets'], run.real)).toBe(1)
    })

    // Rotating APP_SECRET (decision 0007 point 12): backups taken before the last rotation hold values sealed with the old one.
    it('prints APP_SECRET_PREVIOUS too with --show-secrets, when it is set, and says what it is for', async () => {
      const without = deps(await backedUp(), other)
      expect(await runRestore(['handover', folder, '--show-secrets'], without.real)).toBe(0)
      expect(without.out.join('\n')).not.toContain('APP_SECRET_PREVIOUS')
      await rm(folder, { recursive: true, force: true })
      const run = deps(await backedUp(), other)
      run.real.secrets = { ...run.real.secrets, appSecretPrevious: 'PREVIOUSVALUE' }
      expect(await runRestore(['handover', folder, '--show-secrets'], run.real)).toBe(0)
      const at = run.out.indexOf('APP_SECRET_PREVIOUS=PREVIOUSVALUE')
      expect(at).toBeGreaterThan(run.out.indexOf('APP_SECRET=APPSECRETVALUE'))
      expect(run.out[at + 1]).toBe('APP_SECRET_PREVIOUS opens what backups taken before APP_SECRET was last changed hold: set it beside APP_SECRET when restoring one, then run node console/rotate-secrets.mjs.')
      // Without --show-secrets, never.
      await rm(folder, { recursive: true, force: true })
      const before = run.out.length
      expect(await runRestore(['handover', folder], run.real)).toBe(0)
      expect(run.out.slice(before).join('\n')).not.toContain('PREVIOUSVALUE')
    })

    it('refuses a folder that is not empty, and leaves nothing behind when a part is damaged', async () => {
      const bucket = await backedUp()
      const run = deps(bucket, other)
      expect(await runRestore(['handover', folder], run.real)).toBe(0)
      expect(await runRestore(['handover', folder], run.real)).toBe(1)
      expect(run.out.at(-1)).toContain('is not empty')

      const part = `${bucket.manifest.id}/database.dump.enc`
      const changed = Buffer.from(bucket.objects.get(part)!)
      changed[changed.length - 30] = changed[changed.length - 30]! ^ 1
      bucket.objects.set(part, changed)
      const again = join(folder, '..', 'again')
      expect(await runRestore(['handover', again], run.real)).toBe(1)
      expect(run.out.at(-1)).toContain('does not match its manifest')
      expect(await readdir(again).catch(() => null)).toBeNull()
    })
  })
  describe('--from a downloaded backup (decision 0007 point 10.7)', () => {
    let dir: string
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'from-'))
    })
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true })
    })

    /** The .tar the admin's download gives: a README, the manifest and every part as stored; `cut` bytes short. */
    async function downloaded(bucket: Awaited<ReturnType<typeof backedUp>>, cut = 0): Promise<string> {
      const id = bucket.manifest.id
      const names = ['manifest.json.enc', ...bucket.manifest.parts.map(part => part.object)]
      const entries = [
        { name: 'README.md', size: 2, body: new TextEncoder().encode('hi') },
        ...names.map((name) => {
          const body = bucket.objects.get(`${id}/${name}`)!
          return { name: `${id}/${name}`, size: body.length, body }
        })
      ]
      const parts: Buffer[] = []
      for await (const chunk of writeTar(entries)) parts.push(Buffer.from(chunk))
      const archive = Buffer.concat(parts)
      const file = join(dir, `${id}.tar`)
      await writeFile(file, cut ? archive.subarray(0, archive.length - cut) : archive)
      return file
    }

    it('checks and restores from the file with no bucket at all, as from the bucket', async () => {
      const bucket = await backedUp()
      const file = await downloaded(bucket)
      await emptyDatabase({ db: other.owner })
      const run = deps(bucket, other)
      const noBucket = { ...run.real, source: null }
      expect(await runRestore(['check', '--from', file], noBucket)).toBe(0)
      expect(run.out.at(-1)).toBe(`${bucket.manifest.id} checks out: 2 parts, every hash, size and encrypted frame matched.`)
      expect(await runRestore(['restore', '--from', file], noBucket)).toBe(0)
      expect((await other.owner.select().from(teamMembers)).map(row => row.email)).toEqual(['anna@example.org'])
      // Without a bucket and without --from there is nothing to read.
      expect(await runRestore(['list'], noBucket)).toBe(1)
      expect(run.out.at(-1)).toContain('Give a downloaded backup with --from <file>')
    })

    it('refuses a file that is no tar, one cut short, and a changed part, before the database is touched', async () => {
      const bucket = await backedUp()
      const run = deps(bucket, other, ['admin.example.org', 'admin.example.org'])
      const noBucket = { ...run.real, source: null }
      const junk = join(dir, 'junk.tar')
      await writeFile(junk, Buffer.alloc(2048, 7))
      expect(await runRestore(['restore', '--from', junk, '--replace'], noBucket)).toBe(1)
      expect(run.out.at(-1)).toContain('cannot be read as a downloaded backup')
      expect(await runRestore(['restore', '--from', await downloaded(bucket, 1500), '--replace'], noBucket)).toBe(1)
      expect(run.out.at(-1)).toContain('incomplete')

      const part = `${bucket.manifest.id}/database.dump.enc`
      const changed = Buffer.from(bucket.objects.get(part)!)
      changed[changed.length - 30] = changed[changed.length - 30]! ^ 1
      bucket.objects.set(part, changed)
      expect(await runRestore(['restore', '--from', await downloaded(bucket), '--replace'], noBucket)).toBe(1)
      expect(run.out.at(-1)).toContain('does not check out')
      expect(await isDatabaseEmpty(other)).toBe(false)
      expect(run.asked).toEqual([])
      // --from goes with check and restore only, without a backup's name.
      expect(await runRestore(['list', '--from', junk], noBucket)).toBe(1)
      expect(await runRestore(['restore', 'backup-x', '--from', junk], noBucket)).toBe(1)
    })
  })
})

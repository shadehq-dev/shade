import { asTestContext } from '../../../../../test/testing/context.ts'
import { eq } from 'drizzle-orm'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { listUpgradeHistory } from '../../../../../modules/operations/upgrades/server/history.ts'
import { planUpdate, previewUpdate, stepsBetween } from '../../../../../modules/operations/upgrades/server/preview.ts'
import type { ReleaseFile } from '../../../../../modules/operations/upgrades/shared/release.ts'
import type { Actor } from '../../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { log } from '../../../../../kernel/log.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { recordUpgrade } from '../../../../../kernel/upgrades/history.ts'
import { readJournal } from '../../../../../kernel/upgrades/migrations.ts'

/*
 * The update preview and the update history (decision 0004 point 6, batch UP1): what a release file means for this
 * instance, read from its database, and every upgrade recorded so far.
 */

const MIGRATIONS = fileURLToPath(new URL('../../../../../kernel/db/migrations', import.meta.url))

describe('the operator steps between two versions', () => {
  const file: ReleaseFile = {
    format: 1,
    shade: '0.4.0',
    migrations: [],
    steps: [
      { version: '0.4.0', steps: [{ text: 'Set SHADE_NEW.' }] },
      { version: '0.1.0', steps: [{ text: 'Already done.' }] },
      { version: '0.3.0', steps: [{ text: 'For shops.', modules: ['shop'] }, { text: 'For bookings.', modules: ['bookings'] }] },
      { version: '0.2.0', steps: [{ text: 'Redeploy the site.' }] },
      { version: '0.5.0', steps: [{ text: 'Not yet.' }] }
    ]
  }

  it('keeps the releases after the running version, up to the target, oldest first, and the steps for plugins installed here', () => {
    expect(stepsBetween(file, '0.1.0', '0.4.0', new Set(['shop']))).toEqual([
      { version: '0.2.0', text: 'Redeploy the site.', modules: [] },
      { version: '0.3.0', text: 'For shops.', modules: ['shop'] },
      { version: '0.4.0', text: 'Set SHADE_NEW.', modules: [] }
    ])
    expect(stepsBetween(file, '0.4.0', '0.4.0', new Set())).toEqual([])
  })
})

describe('the update preview and history (decision 0004 point 6)', () => {
  let test: TestDatabase
  const admin: Actor = { id: '00000000-0000-4000-8000-0000000000a1', role: 'admin', name: 'Ada' }
  const editor: Actor = { id: '00000000-0000-4000-8000-0000000000b2', role: 'editor', name: 'Ed' }
  const context = (actor: Actor): ServiceContext => asTestContext({
    db: test.db, log, trace, actor, via: 'admin'
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await test.owner.insert(tables.teamMembers).values({ id: admin.id, email: 'ada@example.org', name: 'Ada', role: 'admin' })
  })
  afterEach(async () => {
    await test.drop()
  })

  /** A release one version on: core's migrations so far and one more, a step, and the given modules installed. */
  const nextRelease = async (): Promise<ReleaseFile> => {
    const journal = await readJournal(MIGRATIONS)
    return {
      format: 1,
      shade: '0.2.0',
      migrations: [...journal.map(entry => ({ tag: entry.tag, when: entry.when, note: 'already in' })), { tag: '0099_next', when: Date.now() + 86_400_000, note: 'A column `next`' }],
      steps: [{ version: '0.2.0', steps: [{ text: 'Set SHADE_NEXT.' }] }]
    }
  }
  const install = (name: string, shade: string, extra: Record<string, unknown> = {}) => test.owner.insert(tables.modulePackages).values({ name, version: '1.0.0', package: { name, version: '1.0.0', shade, ...extra }, signedBy: 'rg-digital' })

  it('lists the steps, the migrations the database lacks, and the modules that won\'t run after it', async () => {
    await install('shop', '^0.1.0')
    await install('forms', '>=0.1.0')
    await install('ledger', '>=0.1.0', { requires: { shop: '^1.0.0' } })
    await test.owner.insert(tables.dataMigrationsTable).values({ id: 'core:fill', version: 1, state: 'running' })
    const preview = await planUpdate(test, await nextRelease(), '0.1.0')
    expect(preview).toMatchObject({ from: '0.1.0', to: '0.2.0', direction: 'newer', ready: false })
    expect(preview.steps).toEqual([{ version: '0.2.0', text: 'Set SHADE_NEXT.', modules: [] }])
    expect(preview.migrations).toEqual([{ tag: '0099_next', note: 'A column `next`' }])
    // shop's range ends before 0.2.0; ledger builds on it, so it is left out too.
    expect(preview.modules.map(plugin => plugin.name)).toEqual(['shop', 'ledger'])
    expect(preview.modules[1]!.problem).toContain('left out')
    expect(preview.modules[0]!.problem).toContain('^0.1.0')
    expect(preview.openDataMigrations).toEqual([{ id: 'core:fill', version: 1, state: 'running' }])
  })

  it('counts a package staged for the target in place of the installed one, so it is not listed among those that won\'t run (batch UP2)', async () => {
    await install('shop', '^0.1.0')
    await test.owner.insert(tables.moduleStagedPackages).values({ name: 'shop', version: '2.0.0', package: { name: 'shop', version: '2.0.0', shade: '^0.2.0' }, signedBy: 'rg-digital', accepted: {} })
    const preview = await planUpdate(test, await nextRelease(), '0.1.0')
    expect(preview.modules).toEqual([])
    expect(preview.ready).toBe(true)
    // A package staged for another SHADE than the target's does not count.
    await test.owner.update(tables.moduleStagedPackages).set({ package: { name: 'shop', version: '2.0.0', shade: '^0.3.0' } })
    expect((await planUpdate(test, await nextRelease(), '0.1.0')).modules.map(plugin => plugin.name)).toEqual(['shop'])
  })

  it('is ready when every plugin fits, and says when the file is this version or an older one', async () => {
    await install('forms', '>=0.1.0')
    const file = await nextRelease()
    expect((await planUpdate(test, file, '0.1.0')).ready).toBe(true)
    expect((await planUpdate(test, file, '0.2.0')).direction).toBe('same')
    expect((await planUpdate(test, file, '0.3.0')).direction).toBe('older')
  })

  it('is for admins, audited with who looked, and changes nothing else', async () => {
    const file = await nextRelease()
    await expect(previewUpdate(context(editor), JSON.stringify(file), '0.1.0')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await previewUpdate(context(admin), JSON.stringify(file), '0.1.0')
    const entries = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'upgrades.preview'))
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ actorName: 'Ada', targetType: 'upgrade', targetId: '0.2.0' })
    expect(await test.owner.select().from(tables.upgradeHistory)).toEqual([])
  })

  it('shows the history newest first, with the modules that changed and the backup before each', async () => {
    await recordUpgrade(test.db, { shadeVersion: '0.1.0', modules: { shop: '1.0.0', forms: '1.0.0' }, migrations: { core: ['0000_baseline'], modules: {} }, ranBy: 'admin@a' })
    await recordUpgrade(test.db, { shadeVersion: '0.2.0', modules: { shop: '1.1.0', ledger: '1.0.0' }, migrations: { core: ['0099_next'], modules: { shop: ['0002_x'] } }, ranBy: 'admin@b', backupId: 'backup-20261124T030000Z-from-0034' })
    await expect(listUpgradeHistory(context(editor))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const [newest, first] = await listUpgradeHistory(context(admin))
    expect(newest).toMatchObject({
      shadeFrom: '0.1.0',
      shadeTo: '0.2.0',
      modules: [{ name: 'forms', from: '1.0.0', to: null }, { name: 'ledger', from: null, to: '1.0.0' }, { name: 'shop', from: '1.0.0', to: '1.1.0' }],
      migrations: { core: ['0099_next'], modules: { shop: ['0002_x'] } },
      backupId: 'backup-20261124T030000Z-from-0034',
      ranBy: 'admin@b'
    })
    expect(first).toMatchObject({ shadeFrom: null, backupId: null })
    expect(typeof newest!.ranAt).toBe('string')
  })
})

import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pluginOfContext, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { definePlugin } from '../../../../kernel/plugins/define.ts'
import { validatePlugin } from '../../../../kernel/plugins/loader.ts'
import { loadEntryProbe, PAGES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { entryProbePages } from '../../../testing/fixtures/plugins/entry-probe/server/collections.generated.sql.ts'
import { createEntry, getEntry, publishEntry, saveEntry } from '../../../../features/entries/server/collections.ts'
import { publishMany } from '../../../../features/entries/server/publish-many.ts'
import type { PublishCheck, PublishPrecheck } from '../../../../features/entries/server/publish-checks.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { testActor, testContext } from '../../../testing/context.ts'

/*
 * A plugin's publish prechecks (the `publishPrechecks` feature part, decision 0012): slow work a publish check needs (the
 * website's accessibility check in a worker thread) runs before the publish's transaction, on the version being
 * published, so it holds no row lock and no pooled connection while it runs or waits; the check in the transaction
 * gets what it gave, and core refuses with CONFLICT when the entry was saved meanwhile.
 */

describe('the publishPrechecks slot (static)', () => {
  it('takes prechecks on the plugin\'s own collections only, as functions', () => {
    const precheck: PublishPrecheck = async () => null
    const plugin = (publishPrechecks: unknown) => definePlugin({ name: 'checker', version: '0.1.0', shade: '*', description: 'Test only', publishPrechecks: publishPrechecks as never })
    expect(() => validatePlugin(plugin({ forms: precheck }))).toThrow('publish precheck on "forms" must be on one of the plugin\'s own collections')
    expect(() => validatePlugin({ ...plugin({}), collections: [{ slug: 'checker-items' } as never], db: { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'checker-items': {} } } as never, publishPrechecks: { 'checker-items': 'no' } as never }))
      .toThrow('publish precheck on "checker-items" must be a function (entry, ctx)')
  })
})

describe('publish prechecks', () => {
  let test: TestDatabase
  /** What each precheck saw, and whether the page's row could be locked by others meanwhile. */
  const prechecked: { versionId: string, title: unknown, actor: string | undefined, plugin: string | null, pageFree: boolean }[] = []
  const checked: unknown[] = []
  /** Holds a precheck until the test lets it go. */
  let gate: { begun: Promise<void>, begin: () => void, release: () => void, open: Promise<void>, only?: string } | null = null

  /** Whether another connection can lock a row right now (`NOWAIT`): false while a transaction holds it. */
  const free = async (query: (tx: TestDatabase['db']) => Promise<unknown>) => test.db.transaction(async (tx) => {
    await tx.execute(sql`set local lock_timeout = '1ms'`)
    await query(tx as never)
    return true
  }).catch(() => false)

  const precheck: PublishPrecheck = async (entry, ctx) => {
    if (gate && (!gate.only || gate.only === entry.data.title)) {
      gate.begin()
      await gate.open
    }
    prechecked.push({
      versionId: entry.versionId,
      title: entry.data.title,
      actor: ctx.actor?.name,
      plugin: pluginOfContext(ctx),
      pageFree: await free(tx => tx.select().from(entryProbePages).where(eq(entryProbePages.id, entry.id)).for('update', { noWait: true }))
    })
    return { checkedVersion: entry.versionId }
  }
  /** What the check refuses with, when a test sets it. */
  let refusal: { path: string, message: string }[] = []
  const check: PublishCheck = async (_tx, entry) => {
    checked.push(entry.prechecked)
    return refusal
  }

  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    prechecked.length = 0
    checked.length = 0
    refusal = []
    gate = null
    await loadEntryProbe(test.db, { extend: { publishPrechecks: { [PAGES]: precheck }, publishChecks: { [PAGES]: check } } })
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (name: string): ServiceContext => testContext(test.db, { actor: testActor('admin', name) })
  /** Holds the prechecks (`only`: of the page with that title) until the test lets them go. */
  const hold = (only?: string) => {
    let begin!: () => void
    let release!: () => void
    const begun = new Promise<void>((resolve) => {
      begin = resolve
    })
    const open = new Promise<void>((resolve) => {
      release = resolve
    })
    gate = { begun, begin, release, open, ...(only ? { only } : {}) }
    return gate
  }

  it('runs before the publish\'s transaction, on the version being published, as the plugin\'s code, and hands its result to the check', async () => {
    const page = await createEntry(context('Ann'), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    await publishEntry(context('Dee'), PAGES, page.id, {})
    // The page's row is free while it runs: no transaction of the publish's holds it.
    expect(prechecked).toEqual([{ versionId: page.meta.latestVersionId, title: 'Over ons', actor: 'Dee', plugin: 'entry-probe', pageFree: true }])
    expect(checked).toEqual([{ checkedVersion: page.meta.latestVersionId }])
    expect((await getEntry(context('Ann'), PAGES, page.id)).meta.status).toBe('published')
  })

  it('lets the entry save while its precheck runs, then refuses with CONFLICT; a version asked for by id still publishes', async () => {
    const page = await createEntry(context('Ann'), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    const { begun, release } = hold()
    const publishing = publishEntry(context('Dee'), PAGES, page.id, {}).then(() => 'published', (error: { code?: string }) => error.code)
    await begun
    // Saved meanwhile: it doesn't wait for the publish, which holds nothing yet.
    const saving = saveEntry(context('Ann'), PAGES, page.id, { data: { ...page.data, title: 'Over ons (nieuw)' }, baseVersionId: page.meta.latestVersionId }).then(() => 'saved')
    const outcome = await Promise.race([saving, new Promise(resolve => setTimeout(() => resolve('waiting'), 5000))])
    release()
    expect(outcome).toBe('saved')
    // The latest version is no longer the one checked.
    expect(await publishing).toBe('CONFLICT')
    expect((await getEntry(context('Ann'), PAGES, page.id)).meta.status).toBe('draft')
    expect(checked).toEqual([])

    // A version named by its id is the same whatever was saved since.
    gate = null
    const named = await publishEntry(context('Dee'), PAGES, page.id, { versionId: page.meta.latestVersionId! })
    expect(named.meta.publishedVersionId).toBe(page.meta.latestVersionId)
    expect(checked).toEqual([{ checkedVersion: page.meta.latestVersionId }])
  })

  it('prechecks each item of `publishMany` before its transaction, and runs `around` only after them', async () => {
    const page = await createEntry(context('Ann'), PAGES, { data: { title: 'Lente', slug: 'lente' } })
    let prechecksBeforeAround = -1
    await publishMany(context('Dee'), [{ key: 'spring', collection: PAGES, id: page.id, action: 'publish' }], {
      around: async (_tx, publish) => {
        prechecksBeforeAround = prechecked.length
        await publish()
      }
    })
    // The page's row was not locked while the item was checked, and the check ran once the prechecks were done.
    expect(prechecked).toEqual([expect.objectContaining({ versionId: page.meta.latestVersionId, pageFree: true })])
    expect(prechecksBeforeAround).toBe(1)
    expect(checked).toEqual([{ checkedVersion: page.meta.latestVersionId }])

    // A slow precheck holds the caller's `around` back: nothing of the transaction has begun while it runs.
    const other = await createEntry(context('Ann'), PAGES, { data: { title: 'Zomer', slug: 'zomer' } })
    const { begun, release: go } = hold()
    let started = false
    const publishing = publishMany(context('Dee'), [{ key: 'summer', collection: PAGES, id: other.id, action: 'publish' }], {
      around: async (_tx, publish) => {
        started = true
        await publish()
      }
    }).then(() => 'published', (error: { code?: string }) => error.code)
    await begun
    expect(started).toBe(false)
    go()
    expect(await publishing).toBe('published')
    expect((await getEntry(context('Ann'), PAGES, other.id)).meta.status).toBe('published')
  })

  it('runs the checks for a version that is already live too, refusing as they refuse, and still changes nothing', async () => {
    const page = await createEntry(context('Ann'), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    const first = await publishEntry(context('Dee'), PAGES, page.id, {})
    const rows = async () => ({
      audits: (await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, `collections.${PAGES}.publish`))).length,
      events: (await test.db.select().from(tables.events)).filter(row => row.name === 'entries.entry.published').length
    })
    const before = await rows()
    checked.length = 0

    // Up to date and live: the check still runs (a plugin's check may do its work on a publish), and nothing changes.
    const again = await publishEntry(context('Dee'), PAGES, page.id, {})
    expect(checked).toEqual([{ checkedVersion: page.meta.latestVersionId }])
    expect(again.meta.publishedAt).toBe(first.meta.publishedAt)
    expect(await rows()).toEqual(before)

    // A check that refuses refuses a live version as well, and the entry stays as it was.
    refusal = [{ path: 'title', message: 'Not good enough' }]
    await expect(publishEntry(context('Dee'), PAGES, page.id, {})).rejects.toMatchObject({ code: 'VALIDATION', issues: refusal })
    expect((await getEntry(context('Ann'), PAGES, page.id)).meta.status).toBe('published')
    expect(await rows()).toEqual(before)

    // `publishMany` agrees: a live item runs the checks and is refused as `publishEntry` is.
    await expect(publishMany(context('Dee'), [{ key: 'about', collection: PAGES, id: page.id, action: 'publish' }])).rejects.toMatchObject({ code: 'VALIDATION' })
    refusal = []
    checked.length = 0
    await publishMany(context('Dee'), [{ key: 'about', collection: PAGES, id: page.id, action: 'publish' }])
    expect(checked).toHaveLength(1)
    expect(await rows()).toEqual(before)
  })
})

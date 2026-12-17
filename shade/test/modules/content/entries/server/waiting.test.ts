import { sql } from 'drizzle-orm'
import { pgTable, text } from 'drizzle-orm/pg-core'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { PAGES, POSTS, loadEntryProbe, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { createEntry, getEntry, lockLatestVersion, saveEntry } from '../../../../../modules/content/entries/server/collections.ts'
import type { SaveCheck } from '../../../../../modules/content/entries/server/save-checks.ts'
import { conflict } from '../../../../../kernel/errors.ts'
import { versionsAwaitingPublish } from '../../../../../modules/content/entries/server/waiting.ts'
import { testContext } from '../../../../testing/context.ts'
import { defineModule } from '../../../../../kernel/modules/define.ts'
import { validateModule } from '../../../../../kernel/modules/loader.ts'

/*
 * The versions waiting to be published (decision 0012; the SDK's `versionsAwaitingPublish`): what a module keeps beside
 * an entry's versions (the website's local styles of its nodes) stays while one of them has it. Every owner's, a union
 * of each module's `keptVersions` (E4 point 2); the editorial module's own tests cover what its releases, schedules and
 * review requests keep.
 */
describe('the keptVersions part (static)', () => {
  it('takes a query and the module’s own tables it reads, and refuses another table', () => {
    const own = pgTable('keeper_holds', { versionId: text('version_id') })
    const foreign = pgTable('somebody_else', { versionId: text('version_id') })
    const plugin = (keptVersions: unknown) => defineModule({ name: 'keeper', version: '0.1.0', shade: '*', description: 'Test only', db: { tables: { own }, migrationsFolder: 'migrations' } as never, keptVersions: keptVersions as never })
    const versions = () => sql`select null::text`
    expect(() => validateModule(plugin({ tables: [own], versions }))).not.toThrow()
    expect(() => validateModule(plugin({ tables: [foreign], versions }))).toThrow('keptVersions.tables names somebody_else, which is not one of the module\'s db.tables')
    expect(() => validateModule(plugin(versions))).toThrow('keptVersions must be { tables, versions }')
  })
})

describe('versions waiting to be published', () => {
  let test: TestDatabase

  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test)
  })
  afterEach(async () => {
    await test.drop()
  })

  const admin = (): ServiceContext => testContext(test.db)

  it('names what plugins wait to publish, for as long as they are loaded, each version once', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Summer', slug: 'summer' } })
    const v1 = page.meta.latestVersionId!
    const waiting = () => versionsAwaitingPublish(test, PAGES, page.id)
    // Nobody waits for anything: none.
    expect(await waiting()).toEqual([])
    const v2 = (await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, title: 'Summer 2' }, baseVersionId: v1 })).meta.latestVersionId!
    // The module waits for V2 (in capitals, as some column might keep it) and for V1 too: each once.
    await loadEntryProbe(test, { extend: { keptVersions: { tables: [], versions: (_db, collection, entryId) => sql`select lower(v) from (values (${v2.toUpperCase()}), (${v1})) as kept(v) where ${collection} = ${PAGES} and ${entryId ?? page.id} = ${page.id}` } } })
    expect(await waiting()).toEqual([v1, v2].sort())
    // Only this entry's: another collection, or another entry, holds none of them.
    expect(await versionsAwaitingPublish(test, POSTS, page.id)).toEqual([])
    expect(await versionsAwaitingPublish(test, PAGES, '00000000-0000-4000-8000-000000000000')).toEqual([])
    // Loaded again without it: none.
    await loadEntryProbe(test)
    expect(await waiting()).toEqual([])
  })

  it('never keeps a version a save is replacing: `lockLatestVersion` waits for the save, so its caller sees the new version', async () => {
    // A save that holds the entry's row (FOR UPDATE, in its transaction) until the test lets it go.
    let gate: { begun: () => void, open: Promise<void> } | null = null
    const holding: SaveCheck = async () => {
      if (gate) {
        gate.begun()
        await gate.open
      }
      return []
    }
    await loadEntryProbe(test, { extend: { saveChecks: { [PAGES]: holding } } })
    /** Whether a statement of another connection waits for a lock. */
    const waitingForLock = async () => {
      for (let tries = 0; tries < 100; tries++) {
        const [row] = await test.owner.execute<{ waiting: number }>(sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)
        if (row!.waiting > 0) return 'waiting'
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      return 'not waiting'
    }
    const page = await createEntry(admin(), PAGES, { data: { title: 'Winter', slug: 'winter' } })
    const before = await getEntry(admin(), PAGES, page.id)
    let open!: () => void
    const begun = new Promise<void>((resolve) => {
      gate = { begun: resolve, open: new Promise<void>((go) => {
        open = go
      }) }
    })
    const saving = saveEntry(admin(), PAGES, page.id, { data: { ...before.data, title: 'Winter 2' }, baseVersionId: before.meta.latestVersionId })
    await begun
    // What a module does to keep a version: it read the version the save is replacing, then locks the latest one in its transaction.
    const kept = test.db.transaction(async (tx) => {
      if (await lockLatestVersion({ db: tx }, PAGES, page.id) !== before.meta.latestVersionId) throw conflict({ key: 'entries.errors.changedElsewhere' }, 'Saved again')
    }).then(() => 'kept', (error: { code?: string }) => error.code)
    expect(await Promise.race([kept, waitingForLock()])).toBe('waiting')
    gate = null
    open()
    await saving
    expect(await kept).toBe('CONFLICT')
  })
})

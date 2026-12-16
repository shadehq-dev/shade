import { sql } from 'drizzle-orm'
import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { forModule, type ServiceContext } from '../../../kernel/context.ts'
import { createVault } from '../../../kernel/vault.ts'
import { defineEntity, entityActionsOf, validateEntities, type EntityField } from '../../../kernel/entities/index.ts'
import { moduleData } from '../../../kernel/data/module-data.ts'
import { registerActions, resetPermissions } from '../../../kernel/permissions.ts'
import {
  personalDataHash,
  personalDataOf,
  personalDataOfEntities,
  personalDataPartNames,
  type PersonalDataRow
} from '../../../kernel/personal-data/index.ts'
import { registeredDataMigration } from '../../../kernel/upgrades/data-migrations.ts'
import { listCollections } from '../../../modules/content/entries/shared/index.ts'
import { createEntry, publishEntry, saveEntry, unpublishEntry } from '../../../modules/content/entries/server/collections.ts'
import { deleteEntry, purgeEntry, restoreEntry } from '../../../modules/content/entries/server/trash.ts'
import { scanPersonalRows } from '../../../modules/content/entries/server/personal.ts'
import { recordService, registerEntityService, unregisterEntityServices } from '../../../modules/content/entries/server/entities.ts'
import { db as contentDb } from '../../../modules/content/entries/server/data.ts'
import { findPersonalData, erasePersonalData } from '../../../features/privacy/server/privacy.ts'
import { SYSTEM_ACTOR_ID } from '../../../modules/audit/audit/server/audit.ts'
import { loadEntryProbe, MENU, NOTES, PAGES, probeCollections, probeMenu, probeNotes, probePages, resetEntryProbe } from '../../testing/fixtures/modules/entry-probe/testing.ts'
import { testContext } from '../../testing/context.ts'
import type { CollectionConfig } from '@shadestack/module-sdk/shared'
import { setInstalledModuleSwitch } from '@shadestack/module-sdk/testing'

// Integration tests against Postgres (kernel/db/testing.ts).

/*
 * The personal-data index (RS5g): written in every write's transaction from the fields marked `personal`, it must match
 * a full scan after every kind of write — save, publish, unpublish, trash, restore, purge, a record entity's writes —
 * leave no stale row when a value changes or its row goes, be rebuilt by the data migration under a new instance
 * secret, cover every declared personal field, and answer privacy's look-up and erasure.
 */

// The fixture's collections with fields marked `personal` (RS5a's option), injected through the fixture module's own
// `collections` part: the menu's note as free text, the note's title as a name, the page's SEO description as an
// address. `personal` plans no column, so the fixture's tables hold them as they are.
const personal = (collection: CollectionConfig, name: string, kind: string, nested?: string): CollectionConfig => ({
  ...collection,
  fields: collection.fields.map((field) => {
    if (nested && field.name === nested) {
      const inner = (field as unknown as { fields: readonly Record<string, unknown>[] }).fields
      return { ...field, fields: inner.map(item => item.name === name ? { ...item, personal: kind } : item) }
    }
    return field.name === name ? { ...field, personal: kind } : field
  })
}) as unknown as CollectionConfig

const personalMenu = personal(probeMenu, 'note', 'free text')
const personalNotes = personal(probeNotes, 'title', 'name')
const personalPages = personal(probePages, 'description', 'address', 'seo')
const collections = probeCollections.map(collection =>
  collection.slug === MENU ? personalMenu : collection.slug === NOTES ? personalNotes : collection.slug === PAGES ? personalPages : collection)

// A record entity with personal fields, served by the generated service (RS5b), on a table of its own.
const peopleTable = pgTable('test_personal_people', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name'),
  email: text('email'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid('created_by'),
  updatedBy: uuid('updated_by')
})
const CREATE_PEOPLE_TABLE = `CREATE TABLE test_personal_people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text, email text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid, updated_by uuid
)`
const peopleEntity = defineEntity({
  name: 'people',
  module: 'test-entities',
  label: { singular: 'Person', plural: 'People' },
  behaviour: 'record',
  fields: [
    { kind: 'text', name: 'name', label: 'Name', personal: 'name' },
    { kind: 'text', name: 'email', label: 'Email', personal: 'address' }
  ] as unknown as EntityField[]
})

const VAULT = createVault('a-test-secret-that-is-long-enough-to-use')
const ROTATED = createVault('another-test-secret-that-is-long-enough')

/** Two answers about the same thing, in a fixed order, so a comparison does not depend on row order. */
const keyOf = (row: PersonalDataRow) => `${row.entity}/${row.id}/${row.state}/${row.fieldPath}/${row.hash}`
const sortedKeys = (rows: readonly PersonalDataRow[]): string[] => [...rows].map(keyOf).sort()

describe('the personal-data index (RS5g)', () => {
  let test: TestDatabase
  let people: ReturnType<typeof recordService>
  let menuBase: string | null = null

  beforeEach(async () => {
    menuBase = null
    test = await createTestDatabase()
    const loaded = await loadEntryProbe(test, { extend: { collections } })
    // The record entity's module is on, so its actions are not switched off.
    setInstalledModuleSwitch([...loaded.plugins.map(plugin => plugin.name), 'test-entities'], [...loaded.plugins.map(plugin => plugin.name), 'test-entities'])
    await test.owner.execute(sql`DROP TABLE IF EXISTS test_personal_people`)
    await test.owner.execute(sql.raw(CREATE_PEOPLE_TABLE))
    validateEntities([peopleEntity])
    registerActions('test-entities', entityActionsOf([peopleEntity]) as never, { editor: ['test-entities.people.read'] } as never)
    people = recordService(peopleEntity, { table: peopleTable, handle: moduleData('test-entities').db })
    registerEntityService(peopleEntity, people)
  })
  afterEach(async () => {
    unregisterEntityServices()
    resetPermissions()
    resetEntryProbe()
    await test.drop()
  })
  afterAll(() => {
    resetEntryProbe()
  })

  // The vault keys the index's hashes (RS5g): the writes under test run with this test secret.
  const ctx = (): ServiceContext => testContext(test.db, { actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, vault: VAULT })
  const recordCtx = (): ServiceContext => forModule(ctx(), 'test-entities')
  const edb = () => contentDb({ db: test.db })

  /** The index's answer for `value` over the collections, and the full scan's, which must agree (the scan covers the collections; a record entity's rows are its service's own). */
  const matchesScan = async (kind: 'address' | 'name' | 'free text', value: string) => {
    const hash = personalDataHash(VAULT, kind, value)
    const slugs = new Set<string>([MENU, NOTES, PAGES])
    const fromIndex = sortedKeys((await personalDataOf(test.db, hash)).filter(row => slugs.has(row.entity)))
    const fromScan = sortedKeys(await scanPersonalRows(edb(), VAULT, hash))
    expect(fromIndex).toEqual(fromScan)
    return fromIndex
  }
  /** The index's rows for the collections must be exactly the full scan's. */
  const matchesFullScan = async () => {
    const fromIndex = sortedKeys(await personalDataOfEntities(test.db, [MENU, NOTES, PAGES]))
    const fromScan = sortedKeys(await scanPersonalRows(edb(), VAULT))
    expect(fromIndex).toEqual(fromScan)
  }

  const menuWith = async (note: string | null) => {
    const saved = await saveEntry(ctx(), MENU, '1', { data: { items: [{ label: 'Home', link: { kind: 'url', url: 'https://example.org', newTab: false } }], note, button: null, align: 'left' }, baseVersionId: menuBase })
    menuBase = saved.meta.latestVersionId
  }
  const pageWith = (description: string) => createEntry(ctx(), PAGES, { data: { title: 'Page', slug: 'page', content: { version: 2, nodes: [] }, seo: { title: null, description, image: null, noindex: false } } })

  it('matches a full scan after every kind of write: save, publish, unpublish, trash, restore, purge', async () => {
    // The menu's note holds the person's address; a note's title holds their name; a page's SEO description their address.
    await menuWith('ann@example.org')
    const note = await createEntry(ctx(), NOTES, { data: { title: 'Ann Example' } })
    const page = await pageWith('ann@example.org')
    const person = await people.create(recordCtx(), { data: { name: 'Ann Example', email: 'ann@example.org' } })
    await matchesScan('address', 'ann@example.org')
    await matchesScan('name', 'Ann Example')
    await matchesFullScan()

    // A save changes the working copy's values: the note's title changes, the menu's note goes — no stale row stays.
    await saveEntry(ctx(), NOTES, note.id, { data: { title: 'Ann Example-Byrne' }, baseVersionId: note.meta.latestVersionId })
    await menuWith(null)
    expect(await matchesScan('name', 'Ann Example')).toEqual([])
    await matchesScan('name', 'Ann Example-Byrne')
    await matchesScan('address', 'ann@example.org')
    await matchesFullScan()

    // A publish adds the published version's rows.
    await publishEntry(ctx(), PAGES, page.id, {})
    const published = await matchesScan('address', 'ann@example.org')
    expect(published.filter(row => row.startsWith(`${PAGES}/`))).toHaveLength(2) // working copy and published version
    // A save on top of a publish changes only the working copy's rows.
    const pageData = page.data as { seo: Record<string, unknown> }
    await saveEntry(ctx(), PAGES, page.id, { data: { ...(page.data as Record<string, unknown>), seo: { ...pageData.seo, description: 'ann.byrne@example.org' } }, baseVersionId: (await publishEntry(ctx(), PAGES, page.id, {})).meta.latestVersionId })
    await matchesScan('address', 'ann@example.org')
    await matchesScan('address', 'ann.byrne@example.org')
    // An unpublish leaves the working copy's rows only.
    await unpublishEntry(ctx(), PAGES, page.id)
    const afterUnpublish = await matchesScan('address', 'ann.byrne@example.org')
    expect(afterUnpublish.filter(row => row.includes('/published/'))).toEqual([])
    await publishEntry(ctx(), PAGES, page.id, {})
    await matchesFullScan()

    // A record entity's update and delete: the index follows them.
    await people.update(recordCtx(), person.id, { data: { email: 'ann.byrne@example.org' } })
    expect(sortedKeys(await personalDataOfEntities(test.db, ['test-entities.people']))).toEqual([
      `test-entities.people/${person.id}/latest/email/${personalDataHash(VAULT, 'address', 'ann.byrne@example.org')}`,
      `test-entities.people/${person.id}/latest/name/${personalDataHash(VAULT, 'name', 'Ann Example')}`
    ])
    await matchesScan('address', 'ann.byrne@example.org')
    await people.remove(recordCtx(), person.id)
    expect(await personalDataOfEntities(test.db, ['test-entities.people'])).toEqual([])

    // A trash keeps the entry's rows; a restore as they were; a purge (of the trashed entry) removes them with it.
    await deleteEntry(ctx(), PAGES, page.id)
    await matchesScan('address', 'ann.byrne@example.org')
    await restoreEntry(ctx(), PAGES, page.id)
    await matchesScan('address', 'ann.byrne@example.org')
    await deleteEntry(ctx(), PAGES, page.id)
    await purgeEntry(ctx(), PAGES, page.id)
    expect((await matchesScan('address', 'ann.byrne@example.org')).filter(row => row.startsWith(`${PAGES}/`))).toEqual([])
    await matchesFullScan()
  })

  it('holds no value in clear: only the keyed hash, and a different secret keys it differently', async () => {
    await menuWith('ann@example.org')
    const rows = await personalDataOf(test.db, personalDataHash(VAULT, 'free text', 'ann@example.org'))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ entity: MENU, state: 'latest', fieldPath: 'note', kind: 'free text' })
    expect(JSON.stringify(rows)).not.toContain('ann@example.org')
    // The same value under another instance secret hashes differently, so the old rows find nothing.
    expect(await personalDataOf(test.db, personalDataHash(ROTATED, 'free text', 'ann@example.org'))).toEqual([])
  })

  it('is filled by the data migration, and the rotation rebuilds it under the new secret', async () => {
    await menuWith('ann@example.org')
    await createEntry(ctx(), NOTES, { data: { title: 'Ann Example' } })
    // The migration fills the index from a scan, a batch at a time.
    const task = registeredDataMigration('core:personal-data-index')!.task
    const ctxA = testContext(test.db, { actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, vault: VAULT })
    let batch = await task.run(ctxA as never, { cursor: null, signal: new AbortController().signal })
    while (!batch.done) batch = await task.run(ctxA as never, { cursor: batch.cursor, signal: new AbortController().signal })
    await matchesScan('address', 'ann@example.org')
    await matchesScan('name', 'Ann Example')

    // `rotate-secrets` queues it again: the first batch under the new secret clears the index and refills it, so the
    // old hashes are gone and the new ones answer.
    const ctxB = testContext(test.db, { actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, vault: ROTATED })
    batch = await task.run(ctxB as never, { cursor: null, signal: new AbortController().signal })
    while (!batch.done) batch = await task.run(ctxB as never, { cursor: batch.cursor, signal: new AbortController().signal })
    expect(await personalDataOf(test.db, personalDataHash(VAULT, 'free text', 'ann@example.org'))).toEqual([])
    const rebuilt = await personalDataOf(test.db, personalDataHash(ROTATED, 'free text', 'ann@example.org'))
    expect(rebuilt).toHaveLength(1)
    expect(rebuilt[0]).toMatchObject({ entity: MENU, fieldPath: 'note' })
  })

  it('covers every declared personal field: a test that fails on one the index misses', async () => {
    // Every field marked `personal` of every registered collection and record entity, walked as the collector walks them.
    const declared: string[] = []
    const walk = (fields: readonly { name: string, personal?: string, fields?: unknown }[], entity: string, base: string) => {
      for (const field of fields) {
        if (Array.isArray(field.fields)) walk(field.fields as never, entity, base ? `${base}.${field.name}` : field.name)
        else if (field.personal) declared.push(`${entity}/${base ? `${base}.${field.name}` : field.name}`)
      }
    }
    for (const collection of listCollections()) walk(collection.fields as never, collection.slug, '')
    walk(peopleEntity.fields as never, 'test-entities.people', '')
    expect(declared.sort()).toEqual([
      'entry-probe-menu/note',
      'entry-probe-notes/title',
      'entry-probe-pages/seo.description',
      'test-entities.people/email',
      'test-entities.people/name'
    ])

    await menuWith('ann@example.org')
    await createEntry(ctx(), NOTES, { data: { title: 'Ann Example' } })
    await pageWith('ann@example.org')
    await people.create(recordCtx(), { data: { name: 'Ann Example', email: 'ann@example.org' } })

    // Each declared field's row is in the index once its entry or record is written.
    const indexed = new Set((await personalDataOfEntities(test.db, [...new Set(declared.map(d => d.split('/')[0]!))])).map(row => `${row.entity}/${row.fieldPath}`))
    for (const field of declared) expect(indexed.has(field)).toBe(true)
    // Every part answers: the collections' and each record entity's with personal fields.
    expect(personalDataPartNames()).toContain('entries')
    expect(personalDataPartNames()).toContain('test-entities.people')
  })

  it('answers privacy’s look-up and erasure: find returns what is kept, erase scrubs it and leaves no stale row', async () => {
    await menuWith('ann@example.org')
    const note = await createEntry(ctx(), NOTES, { data: { title: 'Ann Example' } })

    const found = await findPersonalData(ctx(), { email: 'ann@example.org' })
    const entries = found.kinds.find(kind => kind.key === 'entries')
    expect(entries?.records).toEqual([
      { collection: MENU, id: '1', state: 'latest', fieldPath: 'note', kind: 'free text', value: 'ann@example.org' }
    ])

    const erased = await erasePersonalData(ctx(), { email: 'ann@example.org' })
    expect(erased.deleted['entries']).toBe(1)
    // The value is scrubbed in the working copy, and the index holds no row for it; the note's name stays.
    expect(await matchesScan('address', 'ann@example.org')).toEqual([])
    expect(await matchesScan('name', 'Ann Example')).not.toEqual([])
    const after = await findPersonalData(ctx(), { email: 'ann@example.org' })
    expect(after.kinds.find(kind => kind.key === 'entries')).toBeUndefined()
    void note
  })
})

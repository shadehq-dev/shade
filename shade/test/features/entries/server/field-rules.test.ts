import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { log } from '../../../../kernel/log.ts'
import { setCustomRoles, type FieldRules } from '../../../../kernel/permissions.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import {
  compareEntryVersions,
  createEntry,
  getEntry,
  getEntryVersion,
  getPublicEntry,
  listEntries,
  listEntryVersions,
  publishEntry,
  restoreEntryVersion,
  saveEntry,
  unpublishEntry
} from '../../../../features/entries/server/collections.ts'
import { loadEntryProbe, NOTES, PAGES, POSTS, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'

// Field rules of custom roles (decision 0006 point 16), enforced by the entry services. Integration tests against
// Postgres: skipped unless SHADE_TEST_DATABASE_URL is set (see kernel/db/testing.ts).

const verbs = (slug: string, ...list: string[]) => list.map(verb => `collections.${slug}.${verb}`)

describe.skipIf(!TEST_DATABASE_URL)('field rules of custom roles (decision 0006 point 16)', () => {
  let test: TestDatabase

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    await test.db.insert(tables.settings).values({
      id: 1,
      values: { siteName: 'Site', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }] }, defaultSeo: { titleTemplate: '%s' } } as never
    })
    role({ [POSTS]: { excerpt: 'hidden', date: 'read' } })
  })
  afterEach(async () => {
    await test.drop()
  })

  /** The role `writer`: posts, notes and pages, with these field rules. */
  function role(fieldRules: FieldRules) {
    setCustomRoles([{ key: 'writer', actions: [...verbs(POSTS, 'read', 'create', 'update', 'publish'), ...verbs(NOTES, 'read', 'create', 'update'), ...verbs(PAGES, 'read')], fieldRules }])
  }

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })
  const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const writer = () => context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Wim', customRole: 'writer' })

  const adminPost = () => createEntry(admin(), POSTS, { data: { title: 'Fietsen', slug: 'fietsen', date: '2026-11-01', excerpt: 'geheim plan' } })

  it('leaves hidden fields out of what the admin reads: lists, entries, versions and what changed', async () => {
    const post = await adminPost()
    const saved = await saveEntry(admin(), POSTS, post.id, { data: { ...post.data, excerpt: 'ander plan', title: 'Fietsen!' }, baseVersionId: post.meta.latestVersionId })
    await saveEntry(admin(), POSTS, post.id, { data: { excerpt: 'geheim in het Engels', title: 'Cycling' }, baseVersionId: saved.meta.latestVersionId, locale: 'en' })

    const read = await getEntry(writer(), POSTS, post.id)
    expect(read.data).not.toHaveProperty('excerpt')
    expect(read.data).toMatchObject({ title: 'Fietsen!', date: '2026-11-01' })
    expect((await getEntry(writer(), POSTS, post.id, { locale: 'en' })).data).not.toHaveProperty('excerpt')
    expect((await listEntries(writer(), POSTS, {})).items[0]!.data).not.toHaveProperty('excerpt')

    const [latest] = (await listEntryVersions(writer(), POSTS, post.id, {})).items
    const version = await getEntryVersion(writer(), POSTS, post.id, latest!.id)
    expect(version.data).not.toHaveProperty('excerpt')
    expect((version as { translations?: Record<string, Record<string, unknown>> }).translations?.en).not.toHaveProperty('excerpt')
    expect((await getEntryVersion(writer(), POSTS, post.id, latest!.id, { locale: 'en' })).data).not.toHaveProperty('excerpt')

    // What changed between two versions (the version history, reviews, AI changes) never names a hidden field.
    const changes = await compareEntryVersions(writer(), POSTS, post.id, saved.meta.latestVersionId!, { since: post.meta.latestVersionId! })
    expect(changes.map(change => change.path.join('.'))).toEqual(['title'])
    expect((await compareEntryVersions(admin(), POSTS, post.id, saved.meta.latestVersionId!, { since: post.meta.latestVersionId! })).map(change => change.path.join('.')).sort()).toEqual(['excerpt', 'title'])

    // Admins, editors with the defaults and the content API see everything.
    expect((await getEntry(admin(), POSTS, post.id)).data).toHaveProperty('excerpt', 'ander plan')
    expect((await getEntry(context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Eef' }), POSTS, post.id)).data).toHaveProperty('excerpt', 'ander plan')
    await publishEntry(admin(), POSTS, post.id, {})
    expect((await getPublicEntry(writer(), POSTS, 'fietsen')).data).toHaveProperty('excerpt', 'ander plan')
  })

  it('refuses filtering, sorting and searching on a hidden field', async () => {
    await adminPost()
    await expect(listEntries(writer(), POSTS, { where: { excerpt: { contains: 'geheim' } } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(listEntries(writer(), POSTS, { sort: 'excerpt' })).rejects.toMatchObject({ code: 'VALIDATION' })
    // With a hidden field the list searches with its own text filter, over the fields the member sees (the search
    // index holds every field: search.test.ts).
    expect((await listEntries(writer(), POSTS, { search: 'geheim' })).total).toBe(0)
    expect((await listEntries(writer(), POSTS, { search: 'fiets' })).total).toBe(1)
  })

  it('leaves hidden fields out of related entries read with depth', async () => {
    role({ [PAGES]: { content: 'hidden' } })
    const page = await createEntry(admin(), PAGES, { data: { title: 'Over', slug: 'over', content: { version: 2, nodes: [] } } })
    const note = await createEntry(admin(), NOTES, { data: { title: 'Notitie', page: page.id } })
    const read = await getEntry(writer(), NOTES, note.id, { depth: 1 })
    expect(read.data.page).toMatchObject({ id: page.id, data: { title: 'Over' } })
    expect((read.data.page as { data: Record<string, unknown> }).data).not.toHaveProperty('content')
  })

  it('keeps read-only and hidden fields as stored on a save, and refuses one sent changed, naming it', async () => {
    const post = await adminPost()
    const { excerpt: _hidden, ...seen } = post.data
    // The admin's form sends what it shows: the read-only field as it was, the hidden one not at all.
    const saved = await saveEntry(writer(), POSTS, post.id, { data: { ...seen, title: 'Fietsen in de stad' }, baseVersionId: post.meta.latestVersionId })
    expect(saved.data).not.toHaveProperty('excerpt')
    expect((await getEntry(admin(), POSTS, post.id)).data).toMatchObject({ title: 'Fietsen in de stad', excerpt: 'geheim plan', date: '2026-11-01' })

    const base = { baseVersionId: saved.meta.latestVersionId }
    await expect(saveEntry(writer(), POSTS, post.id, { data: { ...seen, date: '2027-01-01' }, ...base }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.date', key: 'entries.errors.fieldReadOnly' }] })
    // A hidden field is refused whatever its value: an equal one would tell what it holds.
    await expect(saveEntry(writer(), POSTS, post.id, { data: { ...seen, excerpt: 'geheim plan' }, ...base }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.excerpt', key: 'entries.errors.fieldHidden' }] })
    // Left out, the read-only field stays too.
    const { date: _date, ...withoutDate } = seen
    await saveEntry(writer(), POSTS, post.id, { data: { ...withoutDate, title: 'Fietsen' }, ...base })
    expect((await getEntry(admin(), POSTS, post.id)).data).toMatchObject({ title: 'Fietsen', excerpt: 'geheim plan', date: '2026-11-01' })
  })

  it('gives read-only and hidden fields their defaults on a create', async () => {
    const created = await createEntry(writer(), POSTS, { data: { title: 'Nieuw', slug: 'nieuw' } })
    expect((await getEntry(admin(), POSTS, created.id)).data).toMatchObject({ title: 'Nieuw', excerpt: null, date: null })
    await expect(createEntry(writer(), POSTS, { data: { title: 'Ander', slug: 'ander', date: '2026-01-01' } }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.date' }] })
    await expect(createEntry(writer(), POSTS, { data: { title: 'Ander', slug: 'ander', excerpt: null } }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.excerpt' }] })
  })

  it('guards another language\'s text the same way', async () => {
    const post = await adminPost()
    const en = await saveEntry(admin(), POSTS, post.id, { data: { title: 'Cycling', excerpt: 'secret plan' }, baseVersionId: post.meta.latestVersionId, locale: 'en' })
    const base = { baseVersionId: en.meta.latestVersionId, locale: 'en' }
    await expect(saveEntry(writer(), POSTS, post.id, { data: { title: 'Biking', excerpt: 'other plan' }, ...base }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.excerpt' }] })
    await saveEntry(writer(), POSTS, post.id, { data: { title: 'Biking' }, ...base })
    expect((await getEntry(admin(), POSTS, post.id, { locale: 'en' })).data).toMatchObject({ title: 'Biking', excerpt: 'secret plan' })
  })

  it('restores a version without touching the fields the member may not change', async () => {
    const post = await adminPost()
    const changed = await saveEntry(admin(), POSTS, post.id, { data: { ...post.data, title: 'Wandelen', excerpt: 'nieuw plan', date: '2026-12-01' }, baseVersionId: post.meta.latestVersionId })
    const restored = await restoreEntryVersion(writer(), POSTS, post.id, post.meta.latestVersionId!, { baseVersionId: changed.meta.latestVersionId })
    expect(restored.data).not.toHaveProperty('excerpt')
    // The title comes back; the hidden and read-only fields keep what they hold now.
    expect((await getEntry(admin(), POSTS, post.id)).data).toMatchObject({ title: 'Fietsen', excerpt: 'nieuw plan', date: '2026-12-01' })
  })

  it('publishes and unpublishes without changing a field, and answers without the hidden ones', async () => {
    const post = await adminPost()
    const published = await publishEntry(writer(), POSTS, post.id, {})
    expect(published.data).not.toHaveProperty('excerpt')
    expect((await unpublishEntry(writer(), POSTS, post.id)).data).not.toHaveProperty('excerpt')
    expect((await getEntry(admin(), POSTS, post.id)).data).toMatchObject({ excerpt: 'geheim plan', date: '2026-11-01' })
  })

  it('holds for a token of the member: a data token keeps its grants, within its owner\'s field rules', async () => {
    const post = await adminPost()
    const token = context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Wim', customRole: 'writer', grants: { [POSTS]: 'write' } })
    expect((await getEntry(token, POSTS, post.id)).data).not.toHaveProperty('excerpt')
    await expect(saveEntry(token, POSTS, post.id, { data: { ...post.data }, baseVersionId: post.meta.latestVersionId })).rejects.toMatchObject({ code: 'VALIDATION' })
  })
})

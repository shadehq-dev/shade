import { and, eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { inReadOnlyTransaction, type ServiceContext } from '../../../../../kernel/context.ts'
import { setModuleSwitch } from '../../../../../kernel/module-switch.ts'
import { setCustomRoles } from '../../../../../modules/team/team/shared/roles.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { createEntry, deleteEntry, listEntries, listPublicEntries, publishEntry, saveEntry, unpublishEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { fingerprintOf, indexEntry, queueRebuilds, searchEntries, searchPublished } from '../../../../../modules/search/search/server/index.ts'
import type { SearchText } from '../../../../../modules/search/search/server/search-text.ts'
import { queryOf, RANKED_MATCHES } from '../../../../../modules/search/search/server/query.ts'
import { REBUILD_PAGE, rebuildPage } from '../../../../../modules/search/search/server/indexer.ts'
import { runQueuedJobs } from '../../../../../kernel/queue/queue.ts'
import { resolveModel } from '../../../../../modules/content/entries/server/index.ts'
import { contextBeforeQuery, hold, waitingOrSettled } from '../../../../testing/interleave.ts'
import { loadEntryProbe, MENU, PAGES, POSTS, probeCollections, probePosts, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { testContext } from '../../../../testing/context.ts'

// Integration tests against Postgres (kernel/db/testing.ts).

const doc = (...paragraphs: string[]) => ({ type: 'doc', content: paragraphs.map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] })) })

describe('search (decision 0008 point 12)', () => {
  let test: TestDatabase

  afterAll(() => {
    resetEntryProbe()
    setModuleSwitch([])
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test)
    setModuleSwitch([])
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor'] = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }): ServiceContext => testContext(test.db, {
    actor
  })
  const admin = () => context()
  /** A read token's actor: it reads published content (`content.read`) and the collections' published entries. */
  const reader = () => context({ id: 'token', role: 'editor', name: 'Site' })

  const post = (title: string, extra: Record<string, unknown> = {}) =>
    createEntry(admin(), POSTS, { data: { title, slug: title.toLowerCase().replace(/\W+/g, '-'), ...extra } })
  const publish = async (id: string) => publishEntry(admin(), POSTS, id, {})
  const documents = () => test.owner.select().from(tables.searchDocuments)
  const titles = async (search: string) => (await listEntries(admin(), POSTS, { search, sort: undefined })).items.map(item => String(item.data.title))

  it('never finds an entry by a field the team member\'s role hides (decision 0010 point 18)', async () => {
    setCustomRoles([{ key: 'writer', actions: ['collections.entry-probe-posts.read'], fieldRules: { [POSTS]: { excerpt: 'hidden' } } }])
    const writer = context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Wim', customRole: 'writer' })
    const entry = await post('Concept', { excerpt: 'geheim plan' })
    await indexEntry(admin(), POSTS, entry.id)
    expect(await titles('geheim')).toEqual(['Concept'])
    expect((await listEntries(writer, POSTS, { search: 'geheim' })).items).toEqual([])
    // What the member sees is still found.
    expect((await listEntries(writer, POSTS, { search: 'conc' })).items.map(item => String(item.data.title))).toEqual(['Concept'])
    setCustomRoles([])
  })

  it('finds a published entry by the stem of a word, ranked by where it matches', async () => {
    const bike = await post('Fietsen in de stad', { excerpt: 'Over fietsen', body: doc('Een tekst over de stad') })
    const body = await post('Wandelen', { body: doc('Ook fietsen kan, maar wandelen is mooier') })
    await publish(bike.id)
    await publish(body.id)
    await indexEntry(admin(), POSTS, bike.id)
    await indexEntry(admin(), POSTS, body.id)

    // "fiets" is the stem of "fietsen" (Dutch is the default language); the title weighs more than the text. Quoted, the
    // word is whole, not one being typed, so it is ranked.
    const found = await searchPublished(reader(), { q: '"fietsen"' })
    expect(found.items.map(item => item.title)).toEqual(['Fietsen in de stad', 'Wandelen'])
    expect(found.items[0]).toMatchObject({ collection: POSTS, id: bike.id, slug: 'fietsen-in-de-stad' })
    const hit = found.items[1]!.highlights[0]!
    expect(hit.field).toBe('body')
    expect(hit.text.slice(hit.ranges[0]![0], hit.ranges[0]![1])).toBe('fietsen')
  })

  it('puts the timeout back as it was after a search inside a request\'s read-only transaction', async () => {
    const bike = await post('Fietsen in de stad')
    await publish(bike.id)
    await indexEntry(admin(), POSTS, bike.id)
    const timeouts = await inReadOnlyTransaction(reader(), async (ctx) => {
      // A timeout the transaction set itself, which the search must not leave reset to the session's.
      await ctx.db.execute(sql`select set_config('statement_timeout', '7s', true)`)
      const [before] = await ctx.db.execute<{ statement_timeout: string }>(sql`show statement_timeout`)
      expect((await searchPublished(ctx, { q: 'fietsen' })).items).toHaveLength(1)
      const [after] = await ctx.db.execute<{ statement_timeout: string }>(sql`show statement_timeout`)
      return [before!.statement_timeout, after!.statement_timeout]
    })
    expect(timeouts).toEqual(['7s', '7s'])
  })

  it('knows websearch syntax: quotes, or and -word, and never fails on odd input', async () => {
    const a = await post('Rode appel', { excerpt: 'fruit' })
    const b = await post('Groene peer', { excerpt: 'fruit' })
    for (const entry of [a, b]) {
      await publish(entry.id)
      await indexEntry(admin(), POSTS, entry.id)
    }
    const ids = async (q: string) => (await searchPublished(reader(), { q })).items.map(item => item.title).sort()
    expect(await ids('"rode appel"')).toEqual(['Rode appel'])
    expect(await ids('rode or groene')).toEqual(['Groene peer', 'Rode appel'])
    expect(await ids('fruit -groene')).toEqual(['Rode appel'])
    expect(await ids('((( "unterminated &:* \\')).toEqual([])
    expect(await ids('!!!')).toEqual([])
  })

  it('matches the last word as a prefix, as you type, and keeps the rest of the syntax', async () => {
    const entry = await post('Fietsen in de stad', { excerpt: 'Over fietsen' })
    const other = await post('Wandelen in het bos')
    for (const found of [entry, other]) {
      await publish(found.id)
      await indexEntry(admin(), POSTS, found.id)
    }
    const titlesOf = async (q: string) => (await searchPublished(reader(), { q })).items.map(item => item.title).sort()
    expect(await titlesOf('fie')).toEqual(['Fietsen in de stad'])
    expect(await titlesOf('in sta')).toEqual(['Fietsen in de stad'])
    expect(await titlesOf('"fietsen in" sta')).toEqual(['Fietsen in de stad'])
    expect(await titlesOf('wandelen or fie')).toEqual(['Fietsen in de stad', 'Wandelen in het bos'])
    // A word left out stays out, and a quoted phrase is not cut short.
    expect(await titlesOf('wandelen or fietsen -stad')).toEqual(['Wandelen in het bos'])
    expect(await titlesOf('"fietsen in"')).toEqual(['Fietsen in de stad'])
    // The admin's lists take it too.
    expect(await titles('wan')).toEqual(['Wandelen in het bos'])
    // Odd characters in the last word are harmless.
    for (const q of ['fie\'; drop table search_documents; --', 'fie)', 'fie:*', '& | !', '\'', 'fie\\']) await expect(searchPublished(reader(), { q })).resolves.toBeDefined()
    // Text that does not end in a word is searched as it is, without a prefix.
    expect(await titlesOf('fie\'')).toEqual([])
    expect(await documents()).not.toHaveLength(0)
  })

  it('gives one word being typed newest first, and ranks anything else among the newest matches (point 12.6)', async () => {
    /** Index rows written as the indexer would, published in Dutch: `title` weighs most, `body` least. */
    const indexed = (rows: { id: string, title: string, body: string, at: string }[]) => test.owner.execute(sql`
      insert into search_documents (collection, entry_id, language, kind, title, parts, vector, fingerprint, entry_at)
      select ${POSTS}, r.id, 'nl', 'published', r.title, '[]'::jsonb,
        setweight(to_tsvector('dutch', r.title), 'A') || setweight(to_tsvector('dutch', r.body), 'D'), 'test', r.at::timestamptz
      from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as r(id text, title text, body text, at text)`)
    const titlesOf = async (q: string) => (await searchPublished(reader(), { q, limit: 3 })).items.map(item => item.title)

    await indexed([
      { id: 'best', title: 'Fietsen in de stad', body: 'fietsen stad fietsen stad', at: '2026-01-01' },
      { id: 'newer', title: 'Weekend', body: 'Een dag fietsen door de stad', at: '2026-02-01' }
    ])
    // Every match of one word being typed ranks about alike, so the newest comes first.
    expect(await titlesOf('fie')).toEqual(['Weekend', 'Fietsen in de stad'])
    expect(await titlesOf('fietsen')).toEqual(['Weekend', 'Fietsen in de stad'])
    // More than that is ranked: the title weighs more than the text.
    expect(await titlesOf('fietsen stad')).toEqual(['Fietsen in de stad', 'Weekend'])

    // Only the newest RANKED_MATCHES are ranked: the best match, older than all of them, falls outside.
    await indexed(Array.from({ length: RANKED_MATCHES }, (_, n) => ({ id: `n${n}`, title: `Dag ${n}`, body: 'fietsen in de stad', at: `2026-03-01T00:00:${String(n % 60).padStart(2, '0')}Z` })))
    const ranked = await titlesOf('fietsen stad')
    expect(ranked).toHaveLength(3)
    expect(ranked).not.toContain('Fietsen in de stad')
    expect(ranked).not.toContain('Weekend')
  })

  it('shortens a prefix in the language of the search', async () => {
    const matches = async (language: string, text: string, query: string) => {
      const [row] = await test.owner.execute<{ found: boolean }>(sql`select to_tsvector(${language}::regconfig, ${text}) @@ ${queryOf(language === 'dutch' ? 'nl' : 'en', query)} as found`)
      return row!.found
    }
    expect(await matches('english', 'They were running fast', 'ru')).toBe(true)
    expect(await matches('english', 'They were running fast', 'jump')).toBe(false)
    expect(await matches('dutch', 'De fietsen staan buiten', 'fiet')).toBe(true)
    expect(await matches('dutch', 'De fietsen staan buiten', 'buit')).toBe(true)
  })

  it('removes accents where the database allows it', async () => {
    const entry = await post('Café de Zon')
    await publish(entry.id)
    await indexEntry(admin(), POSTS, entry.id)
    const [row] = await test.owner.execute<{ found: string }>(sql`select search_normalize('Café') as found`)
    // The migration creates unaccent when it may; the test server (Postgres' own image) allows it.
    expect(row!.found).toBe('Cafe')
    expect((await searchPublished(reader(), { q: 'cafe' })).items.map(item => item.title)).toEqual(['Café de Zon'])
    // The highlight keeps the accent of the text.
    expect((await searchPublished(reader(), { q: 'cafe' })).items[0]!.highlights[0]).toMatchObject({ text: 'Café', ranges: [[0, 4]] })
  })

  it('shows drafts only to the admin, and only the published version to the site', async () => {
    const entry = await post('Concept', { excerpt: 'geheim plan' })
    await indexEntry(admin(), POSTS, entry.id)
    // A draft: in the admin's lists, not on the site.
    expect(await titles('geheim')).toEqual(['Concept'])
    expect((await searchPublished(reader(), { q: 'geheim' })).items).toEqual([])

    await publish(entry.id)
    const draft = await saveEntry(admin(), POSTS, entry.id, { data: { ...entry.data, excerpt: 'nieuw plan' }, baseVersionId: (await listEntries(admin(), POSTS, {})).items[0]!.meta.latestVersionId })
    await indexEntry(admin(), POSTS, entry.id)
    // The site still has the published text; the admin has the draft's.
    expect((await searchPublished(reader(), { q: 'geheim' })).items.map(item => item.title)).toEqual(['Concept'])
    expect((await searchPublished(reader(), { q: 'nieuw' })).items).toEqual([])
    expect(await titles('nieuw')).toEqual(['Concept'])
    expect(await titles('geheim')).toEqual([])
    expect(draft.meta.hasUnpublishedChanges).toBe(true)

    await unpublishEntry(admin(), POSTS, entry.id)
    await indexEntry(admin(), POSTS, entry.id)
    expect((await searchPublished(reader(), { q: 'geheim' })).items).toEqual([])
    expect(await titles('nieuw')).toEqual(['Concept'])
  })

  it('never puts unpublished text back when two jobs index one entry at once (concurrency pass)', async () => {
    const entry = await post('Concept', { excerpt: 'geheim plan' })
    await publish(entry.id)
    // The first job read the published entry and is held before it writes; the entry is unpublished, and the job that
    // change queued runs meanwhile.
    const held = hold()
    const first = indexEntry(contextBeforeQuery(admin(), 'delete', tables.searchDocuments, held.wait), POSTS, entry.id)
    await held.reached
    await unpublishEntry(admin(), POSTS, entry.id)
    const second = indexEntry(admin(), POSTS, entry.id)
    await waitingOrSettled(test.db, second)
    held.release()
    await Promise.all([first, second])
    expect((await searchPublished(reader(), { q: 'geheim' })).items).toEqual([])
    expect((await documents()).map(row => row.kind)).toEqual(['working'])
  })

  it('holds the entry\'s lock only for the writes: a slow plugin searchText runs before the transaction (evaluation P44)', async () => {
    // The plugin's searchText for the page's json field waits on a gate the test holds (the SDK's type is sync; the
    // thread task awaits what the function gives, so a promise works at runtime).
    let started!: () => void
    const began = new Promise<void>((resolve) => {
      started = resolve
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const content = (async () => {
      started()
      await gate
      return 'plugin tekst'
    }) as unknown as SearchText
    await loadEntryProbe(test, { extend: { searchText: { content } } })
    const page = await createEntry(admin(), PAGES, { data: { title: 'Langzaam', slug: 'langzaam', content: { version: 2, nodes: [] } } })
    await publishEntry(admin(), PAGES, page.id, {})

    const running = indexEntry(admin(), PAGES, page.id)
    await began
    // While the plugin's searchText is still running, the entry's advisory lock is free and nothing is written yet.
    const lockKey = `shade:search.entry:${PAGES}:${page.id}`
    const [taken] = await test.owner.execute<{ taken: boolean }>(sql`select pg_try_advisory_lock(hashtext(${lockKey})) as taken`)
    expect(taken!.taken).toBe(true)
    await test.owner.execute(sql`select pg_advisory_unlock(hashtext(${lockKey}))`)
    expect(await documents()).toHaveLength(0)
    release()
    await running
    expect(await documents()).not.toHaveLength(0)
    expect((await searchPublished(reader(), { q: 'plugin' })).items.map(item => item.title)).toEqual(['Langzaam'])
  })

  it('never indexes a field the public API hides, for the site', async () => {
    // The excerpt is not among the public fields.
    const narrow = { ...probePosts, publicApi: { fields: ['title', 'slug', 'body'] } }
    await loadEntryProbe(test, { collections: [narrow], extend: { collections: probeCollections.map(collection => (collection.slug === POSTS ? narrow : collection)) } })
    const entry = await post('Open', { excerpt: 'interne notitie', body: doc('openbare tekst') })
    await publish(entry.id)
    await indexEntry(admin(), POSTS, entry.id)
    expect((await searchPublished(reader(), { q: 'interne' })).items).toEqual([])
    expect((await searchPublished(reader(), { q: 'openbare' })).items).toHaveLength(1)
    // The admin finds the hidden field.
    expect(await titles('interne')).toEqual(['Open'])
    // The site's list search sees the public fields only, too.
    expect((await listPublicEntries(reader(), POSTS, { search: 'interne' })).items).toEqual([])
    expect((await listPublicEntries(reader(), POSTS, { search: 'openbare' })).items).toHaveLength(1)
  })

  it('searches the public list of a singleton, whose id is no uuid (codebase review F4)', async () => {
    const menu = await saveEntry(admin(), MENU, '1', { data: { items: [], note: 'Openingstijden' }, baseVersionId: null })
    await publishEntry(admin(), MENU, '1', { versionId: menu.meta.latestVersionId! })
    await indexEntry(admin(), MENU, '1')
    expect((await listPublicEntries(reader(), MENU, { search: 'openingstijden' })).items.map(item => item.id)).toEqual(['1'])
  })

  it('searches only the collections the caller may read and a collection that has a public API', async () => {
    const entry = await post('Zichtbaar')
    await publish(entry.id)
    await indexEntry(admin(), POSTS, entry.id)
    const page = await createEntry(admin(), PAGES, { data: { title: 'Zichtbaar ook', slug: 'zichtbaar', content: { version: 2, nodes: [] } } })
    await publishEntry(admin(), PAGES, page.id, {})
    await indexEntry(admin(), PAGES, page.id)
    expect((await searchPublished(reader(), { q: 'zichtbaar' })).items).toHaveLength(2)
    expect((await searchPublished(reader(), { q: 'zichtbaar', collections: [POSTS] })).items.map(item => item.collection)).toEqual([POSTS])
    // A collection that does not exist is not revealed: nothing found.
    expect((await searchPublished(reader(), { q: 'zichtbaar', collections: ['nope'] })).items).toEqual([])
    await expect(searchPublished(context(null), { q: 'zichtbaar' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('refuses input past its limits and pages with a cursor', async () => {
    for (const title of ['Een pagina', 'Twee pagina', 'Drie pagina']) {
      const entry = await post(title)
      await publish(entry.id)
      await indexEntry(admin(), POSTS, entry.id)
    }
    await expect(searchPublished(reader(), { q: 'x'.repeat(201) })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(searchPublished(reader(), { q: '   ' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(searchPublished(reader(), { q: 'pagina', limit: 51 })).rejects.toMatchObject({ code: 'VALIDATION' })
    const first = await searchPublished(reader(), { q: 'pagina', limit: 2 })
    expect(first.items).toHaveLength(2)
    expect(first.next).toBe('2')
    const second = await searchPublished(reader(), { q: 'pagina', limit: 2, cursor: first.next! })
    expect(second.items).toHaveLength(1)
    expect(second.next).toBeNull()
    expect(new Set([...first.items, ...second.items].map(item => item.id)).size).toBe(3)
    expect((await searchPublished(reader(), { q: 'pagina', cursor: 'abc' })).items).toEqual([])
  })

  it('gets each change of an entry as a delivery, and takes the entry out when it is deleted', async () => {
    const entry = await post('Te verwijderen')
    await publish(entry.id)
    const queued = () => test.owner.select().from(tables.queueOutbox).where(eq(tables.queueOutbox.queue, 'events:search.index'))
    // Create, publish: one delivery each, written with the change (decision 0014).
    expect(await queued()).toHaveLength(2)
    await indexEntry(admin(), POSTS, entry.id)
    expect(await documents()).not.toHaveLength(0)
    await deleteEntry(admin(), POSTS, entry.id)
    await indexEntry(admin(), POSTS, entry.id)
    expect(await documents()).toHaveLength(0)
  })

  it('builds a collection again when its fields change or it was never indexed', async () => {
    const entries = []
    for (const title of ['Alfa', 'Beta', 'Gamma']) {
      const entry = await post(title)
      await publish(entry.id)
      entries.push(entry)
    }
    const waiting = () => test.owner.select().from(tables.queueOutbox).where(and(eq(tables.queueOutbox.queue, 'search.rebuild'), eq(tables.queueOutbox.key, `rebuild:${POSTS}`)))
    expect(await queueRebuilds(admin())).toContain(POSTS)
    expect(await waiting()).toHaveLength(1)

    let after: string | null = null
    do after = await rebuildPage(admin(), POSTS, after)
    while (after !== null)
    expect(new Set((await documents()).filter(row => row.collection === POSTS).map(row => row.entryId))).toEqual(new Set(entries.map(entry => entry.id)))
    // Built: nothing more to queue (the waiting job is the one from before).
    expect(await queueRebuilds(admin())).not.toContain(POSTS)

    // A language added changes what the rows were built under.
    const model = resolveModel(POSTS)
    expect(fingerprintOf(model, ['nl'])).not.toBe(fingerprintOf(model, ['nl', 'en']))
    expect(fingerprintOf(model, ['nl'])).toBe(fingerprintOf(model, ['nl']))
  })

  it('builds a collection through the worker\'s jobs, a page at a time, each page queuing the next', async () => {
    const entries = []
    for (let index = 0; index <= REBUILD_PAGE; index++) entries.push(await post(`Bericht ${index}`))
    await test.owner.delete(tables.queueOutbox)
    expect(await queueRebuilds(admin())).toContain(POSTS)
    // The first page, then the rest: the next page replaces the page that ran, under the collection's key.
    expect(await runQueuedJobs(admin())).toEqual(['search.rebuild'])
    expect(new Set((await documents()).map(row => row.entryId)).size).toBe(REBUILD_PAGE)
    expect(await runQueuedJobs(admin())).toEqual(['search.rebuild'])
    expect(await runQueuedJobs(admin())).toEqual([])
    expect(new Set((await documents()).filter(row => row.collection === POSTS).map(row => row.entryId))).toEqual(new Set(entries.map(entry => entry.id)))
    expect(await queueRebuilds(admin())).not.toContain(POSTS)
  })

  it('finds drafts for the admin’s search palette, only in collections the team member may read, at most five', async () => {
    const draft = await post('Kerstmarkt concept')
    await indexEntry(admin(), POSTS, draft.id)
    const found = await searchEntries(admin(), { q: 'kerst' })
    expect(found.items).toEqual([{ id: `${POSTS}:${draft.id}`, title: 'Kerstmarkt concept', detail: expect.any(String), to: `/collections/${POSTS}/${draft.id}` }])
    for (let index = 0; index < 6; index++) await indexEntry(admin(), POSTS, (await post(`Kerstboom ${index}`)).id)
    expect((await searchEntries(admin(), { q: 'kerst' })).items).toHaveLength(5)

    // A role that may read only the pages finds none of the posts; one with no content.read is refused.
    setCustomRoles([{ key: 'pages-only', actions: ['content.read', `collections.${PAGES}.read`] }])
    expect((await searchEntries(context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Piet', customRole: 'pages-only' }), { q: 'kerst' })).items).toEqual([])
    setCustomRoles([])
    await expect(searchEntries(context(null), { q: 'kerst' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(searchEntries(admin(), { q: 'k' })).rejects.toMatchObject({ code: 'VALIDATION' })
    // Nothing while the feature is off.
    setModuleSwitch(['search'])
    expect(await searchEntries(admin(), { q: 'kerst' })).toEqual({ items: [] })
  })

  it('lists with its own text filter while the feature is off, and with the index when it is on', async () => {
    const entry = await post('Stad en land')
    await indexEntry(admin(), POSTS, entry.id)
    setModuleSwitch(['search'])
    // The old filter: part of a word matches, anywhere in it.
    expect(await titles('tad')).toEqual(['Stad en land'])
    await expect(searchPublished(reader(), { q: 'stad' })).resolves.toEqual({ items: [], next: null })
    setModuleSwitch([])
    expect(await titles('tad')).toEqual([])
    expect(await titles('sta')).toEqual(['Stad en land'])
    expect(await titles('stad')).toEqual(['Stad en land'])
  })
})

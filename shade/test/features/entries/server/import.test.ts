import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import sharp from 'sharp'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import type { Actor } from '../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { log } from '../../../../kernel/log.ts'
import { setCustomRoles } from '../../../../kernel/permissions.ts'
import { trace } from '../../../../kernel/trace.ts'
import { systemActor } from '../../../../kernel/actor.ts'
import { createEntry, deleteEntry, getEntry, listEntries, listEntryVersions, publishEntry } from '../../../../features/entries/server/collections.ts'
import { checkEntryImport, entryImportProblemsCsv, getEntryImport, IMPORT_BATCH, resolveReferences, runImportBatch, startEntryImport } from '../../../../features/entries/server/import.ts'
import { resolveModel } from '../../../../features/entries/server/model.ts'
import { setLimits } from '../../../../features/limits/server/index.ts'
import { purgeExpired, updateRetention } from '../../../../features/retention/server/retention.ts'
import { createLocalFiles } from '../../../../features/media/server/files/index.ts'
import { uploadMedia } from '../../../../features/media/server/media.ts'
import { runQueuedJobs } from '../../../../features/queue/server/index.ts'
import { loadEntryProbe, NOTES, PAGES, POSTS, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'

// Importing entries into one collection (decision 0005 point 15). Integration tests against Postgres: skipped unless
// SHADE_TEST_DATABASE_URL is set (see kernel/db/testing.ts).

const csv = (text: string) => ({ name: 'posts.csv', data: new TextEncoder().encode(text) })
const json = (value: unknown) => ({ name: 'posts.json', data: new TextEncoder().encode(JSON.stringify(value)) })
const verbs = (slug: string, ...list: string[]) => list.map(verb => `collections.${slug}.${verb}`)

describe.skipIf(!TEST_DATABASE_URL)('importing entries (decision 0005 point 15)', () => {
  let test: TestDatabase
  let root: string
  let editor: Actor
  let writer: Actor

  afterAll(() => {
    resetEntryProbe()
    setCustomRoles([])
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    root = await mkdtemp(path.join(tmpdir(), 'shade-import-'))
    await test.db.insert(tables.settings).values({
      id: 1,
      values: { siteName: 'Site', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }] }, defaultSeo: { titleTemplate: '%s' } } as never
    })
    // The role `writer`: creates posts, may not change them; its excerpt hidden, its date read only.
    setCustomRoles([{ key: 'writer', actions: verbs(POSTS, 'read', 'create'), fieldRules: { [POSTS]: { excerpt: 'hidden', date: 'read' } } }])
    await test.db.insert(tables.customRoles).values({ key: 'writer', name: 'Writer', actions: verbs(POSTS, 'read', 'create') })
    const [eva] = await test.db.insert(tables.teamMembers).values({ email: 'eva@example.org', name: 'Eva', role: 'editor' }).returning()
    const [wim] = await test.db.insert(tables.teamMembers).values({ email: 'wim@example.org', name: 'Wim', role: 'editor', customRole: 'writer' }).returning()
    editor = { id: eva!.id, role: 'editor', name: 'Eva' }
    writer = { id: wim!.id, role: 'editor', name: 'Wim', customRole: 'writer' }
  })
  afterEach(async () => {
    setLimits()
    await test.drop()
    await rm(root, { recursive: true, force: true })
  })

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    files: createLocalFiles({ root, publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })
  const as = (actor: Actor = editor) => context(actor)
  const admin = () => context({ ...editor, role: 'admin' })
  /** The worker: the queue's jobs as the system, until none are due. */
  const work = async () => {
    for (let round = 0; round < 20; round++) if (!(await runQueuedJobs(context(systemActor('queue')))).length) return
  }
  const post = (title: string, slug: string, extra: Record<string, unknown> = {}) => createEntry(as(), POSTS, { data: { title, slug, ...extra } })

  it('answers per row in a dry run: a new draft, a new version of which entry, or what is wrong; and writes nothing', async () => {
    const fietsen = await post('Fietsen', 'fietsen')
    const wandelen = await post('Wandelen', 'wandelen')
    const check = await checkEntryImport(as(), POSTS, csv([
      'id,title,slug,date,body,colour',
      ',Zwemmen,zwemmen,2026-11-14,,blue',
      ',Fietsen in de regen,fietsen,,,',
      `${wandelen.id},Wandelen!,wandelen-2,,,`,
      ',Leeg,niet een slug,,,',
      ',Datum,datum,14-11-2026,,',
      '00000000-0000-4000-8000-000000000000,Weg,weg,,,'
    ].join('\r\n')))
    expect(check.ignoredColumns).toEqual([{ column: 'body', reason: 'nested' }, { column: 'colour', reason: 'unknown' }])
    expect(check.rows).toEqual([
      { row: 2, action: 'create', title: 'Zwemmen' },
      { row: 3, action: 'update', entry: { id: fietsen.id, title: 'Fietsen' }, title: 'Fietsen in de regen' },
      { row: 4, action: 'update', entry: { id: wandelen.id, title: 'Wandelen' }, title: 'Wandelen!' },
      { row: 5, action: 'error', issues: [expect.objectContaining({ field: 'slug' })] },
      { row: 6, action: 'error', issues: [expect.objectContaining({ field: 'date' })] },
      { row: 7, action: 'error', issues: [expect.objectContaining({ field: 'id', key: 'entries.import.errors.idNotFound' })] }
    ])
    expect(check.totals).toEqual({ create: 1, update: 2, error: 3 })
    expect((await listEntries(as(), POSTS, {})).total).toBe(2)
    expect((await getEntry(as(), POSTS, fietsen.id)).data.title).toBe('Fietsen')
  })

  it('creates drafts and updates entries by slug and by id as new versions, publishing nothing', async () => {
    const fietsen = await post('Fietsen', 'fietsen', { excerpt: 'Op de fiets' })
    const published = await publishEntry(as(), POSTS, fietsen.id, {})
    const wandelen = await post('Wandelen', 'wandelen')
    const started = await startEntryImport(as(), POSTS, json([
      { title: 'Zwemmen', slug: 'zwemmen' },
      { title: 'Fietsen in de regen', slug: 'fietsen' },
      { id: wandelen.id, title: 'Wandelen!', slug: 'wandelen-2' },
      { id: wandelen.id, title: 'Wandelen!', slug: 'wandelen-2' }
    ]))
    expect(started).toMatchObject({ status: 'running', total: 4, done: 0 })
    await work()

    const result = await getEntryImport(as(), POSTS, started.id)
    expect(result).toMatchObject({ status: 'done', total: 4, done: 4, created: 1, updated: 2, unchanged: 1, skipped: 0, failed: 0, problems: [], createdBy: { id: editor.id, name: 'Eva' } })
    const zwemmen = (await listEntries(as(), POSTS, { where: { slug: { eq: 'zwemmen' } } })).items[0]!
    expect(zwemmen.meta).toMatchObject({ status: 'draft', publishedVersionId: null, createdBy: editor.id })
    // An update keeps what the file leaves out, and the published version stays live.
    const updated = await getEntry(as(), POSTS, fietsen.id)
    expect(updated.data).toMatchObject({ title: 'Fietsen in de regen', slug: 'fietsen', excerpt: 'Op de fiets' })
    expect(updated.meta).toMatchObject({ status: 'published', publishedVersionId: published.meta.publishedVersionId, hasUnpublishedChanges: true })
    expect((await listEntryVersions(as(), POSTS, fietsen.id, {})).items[0]).toMatchObject({ note: 'Imported', authorId: editor.id })
    expect((await getEntry(as(), POSTS, wandelen.id)).data).toMatchObject({ title: 'Wandelen!', slug: 'wandelen-2' })
    expect((await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, `collections.${POSTS}.import`))).map(entry => entry.actorId)).toEqual([editor.id])
    expect((await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, `collections.${POSTS}.create`))).filter(entry => entry.summary.includes('Zwemmen')).map(entry => entry.actorId)).toEqual([editor.id])
  })

  it('imports a language\'s text into the entries it names, by the slug in that language or the default one', async () => {
    const fietsen = await post('Fietsen', 'fietsen', { excerpt: 'Op de fiets' })
    await startEntryImport(as(), POSTS, csv('slug,title,excerpt\nfietsen,Cycling,By bike\nnieuw,New,\n'), { locale: 'en', skipErrors: true })
    await work()
    expect((await getEntry(as(), POSTS, fietsen.id, { locale: 'en' })).data).toMatchObject({ title: 'Cycling', excerpt: 'By bike' })
    expect((await getEntry(as(), POSTS, fietsen.id)).data).toMatchObject({ title: 'Fietsen', excerpt: 'Op de fiets' })
    const check = await checkEntryImport(as(), POSTS, csv('slug,locale,title,date\nfietsen,en,Cycling again,2026-01-01\nnieuw,en,New,\nfietsen,de,Radfahren,\n'))
    expect(check.rows).toEqual([
      { row: 2, action: 'error', issues: [expect.objectContaining({ field: 'date', key: 'entries.import.errors.notTranslatable' })] },
      { row: 3, action: 'error', issues: [expect.objectContaining({ key: 'entries.import.errors.languageNeedsEntry' })] },
      { row: 4, action: 'error', issues: [expect.objectContaining({ field: 'locale', key: 'entries.import.errors.unknownLanguage' })] }
    ])
  })

  it('looks up relations by slug and media by file name, and says which it could not find', async () => {
    const page = await createEntry(as(), PAGES, { data: { title: 'Over', slug: 'over', content: { version: 2, nodes: [] } } })
    const photo = new Uint8Array(await sharp({ create: { width: 40, height: 40, channels: 3, background: '#3a7' } }).jpeg().toBuffer())
    const media = await uploadMedia(as(), { filename: 'fiets.jpg', claimedMime: 'image/jpeg', data: photo })
    const check = await checkEntryImport(as(), POSTS, csv(`title,slug,image\nMet foto,met-foto,fiets.jpg\nZonder,zonder,weg.jpg\nOp id,op-id,${media.id}\n`))
    expect(check.rows.map(row => row.action)).toEqual(['create', 'error', 'create'])
    expect(check.rows[1]).toMatchObject({ issues: [{ field: 'image', key: 'entries.import.errors.fileNotFound', params: { value: 'weg.jpg' } }] })
    await startEntryImport(as(), POSTS, json([{ title: 'Met foto', slug: 'met-foto', image: 'fiets.jpg' }]))
    await work()
    expect((await listEntries(as(), POSTS, {})).items[0]!.data.image).toEqual({ mediaId: media.id })

    // The fixture's only relation is on notes, a collection without drafts, which an import refuses (it would be live at
    // once): its lookup is checked on its own.
    await expect(checkEntryImport(as(), NOTES, csv('title,page\nA,over\n'))).rejects.toMatchObject({ code: 'VALIDATION', key: 'entries.import.errors.noDrafts' })
    const rows = [
      { row: 1, values: {}, locale: undefined, target: null, data: { page: 'over' }, issues: [] },
      { row: 2, values: {}, locale: undefined, target: null, data: { page: 'weg' }, issues: [] },
      { row: 3, values: {}, locale: undefined, target: null, data: { page: page.id }, issues: [] }
    ]
    await resolveReferences(test.db, resolveModel(NOTES), rows)
    expect(rows.map(row => row.data.page)).toEqual([page.id, 'weg', page.id])
    expect(rows[1]!.issues).toEqual([expect.objectContaining({ field: 'page', key: 'entries.import.errors.entryNotFound', params: { item: 'page', value: 'weg' } })])
  })

  it('checks every row against the member\'s actions, row by row', async () => {
    const fietsen = await post('Fietsen', 'fietsen')
    const check = await checkEntryImport(as(writer), POSTS, csv('title,slug\nNieuw,nieuw\nFietsen!,fietsen\n'))
    expect(check.rows).toEqual([
      { row: 2, action: 'create', title: 'Nieuw' },
      { row: 3, action: 'error', issues: [expect.objectContaining({ key: 'entries.import.errors.mayNotUpdate' })] }
    ])
    expect((await getEntry(as(), POSTS, fietsen.id)).data.title).toBe('Fietsen')
    // Neither create nor update: no import at all; a singleton has nothing to import into.
    setCustomRoles([{ key: 'writer', actions: verbs(POSTS, 'read') }])
    await expect(checkEntryImport(as(writer), POSTS, csv('title,slug\nA,a\n'))).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'entries.import.errors.forbidden' })
    await expect(checkEntryImport(as(), 'entry-probe-menu', csv('note\nA\n'))).rejects.toMatchObject({ code: 'VALIDATION', key: 'entries.import.errors.singleton' })
  })

  it('runs each row as the member, with their role as it is when it runs', async () => {
    setCustomRoles([{ key: 'writer', actions: verbs(POSTS, 'read', 'create') }])
    const started = await startEntryImport(as(writer), POSTS, csv('title,slug\nEen,een\nTwee,twee\n'))
    // Their role loses create before the worker gets to it: every row fails, as their own save would.
    setCustomRoles([{ key: 'writer', actions: verbs(POSTS, 'read') }])
    await work()
    const result = await getEntryImport(as(writer), POSTS, started.id)
    expect(result).toMatchObject({ status: 'done', created: 0, failed: 2 })
    expect(result.problems[0]).toMatchObject({ row: 2, outcome: 'failed', issues: [expect.objectContaining({ message: expect.stringContaining('may not perform "collections.entry-probe-posts.create"') })] })
    // A member no longer active: the import stops.
    setCustomRoles([{ key: 'writer', actions: verbs(POSTS, 'read', 'create') }])
    const next = await startEntryImport(as(writer), POSTS, csv('title,slug\nDrie,drie\n'))
    await test.db.update(tables.teamMembers).set({ active: false }).where(eq(tables.teamMembers.id, writer.id))
    await work()
    expect(await getEntryImport(as(writer), POSTS, next.id)).toMatchObject({ status: 'failed', error: 'The team member who started this import is no longer active', created: 0 })
  })

  it('holds an update to the entry limit of the member\'s role, in the dry run and when the row runs (decision 0006 point 17)', async () => {
    const theirs = await post('Fietsen', 'fietsen')
    const writerCtx = as(writer)
    setCustomRoles([{ key: 'writer', actions: verbs(POSTS, 'read', 'create', 'update'), entryLimits: { [POSTS]: 'own' } }])
    const mine = await createEntry(writerCtx, POSTS, { data: { title: 'Wandelen', slug: 'wandelen' } })
    const check = await checkEntryImport(writerCtx, POSTS, csv('title,slug\nFietsen!,fietsen\nWandelen!,wandelen\nNieuw,nieuw\n'))
    expect(check.rows).toEqual([
      { row: 2, action: 'error', issues: [expect.objectContaining({ key: 'entries.errors.onlyOwn', message: 'Your role may change only the posts you created' })] },
      { row: 3, action: 'update', entry: { id: mine.id, title: 'Wandelen' }, title: 'Wandelen!' },
      { row: 4, action: 'create', title: 'Nieuw' }
    ])
    // Limited after the import started: the row's own save refuses it.
    setCustomRoles([{ key: 'writer', actions: verbs(POSTS, 'read', 'create', 'update') }])
    const started = await startEntryImport(writerCtx, POSTS, csv('title,slug\nFietsen!,fietsen\n'))
    setCustomRoles([{ key: 'writer', actions: verbs(POSTS, 'read', 'create', 'update'), entryLimits: { [POSTS]: 'group' } }])
    await work()
    expect((await getEntryImport(writerCtx, POSTS, started.id)).problems).toEqual([{ row: 2, outcome: 'failed', issues: [expect.objectContaining({ key: 'entries.errors.onlyGroup' })] }])
    expect((await getEntry(as(), POSTS, theirs.id)).data.title).toBe('Fietsen')
  })

  it('holds a row to the member\'s field rules: a hidden column is refused, a read-only one may not change', async () => {
    const fietsen = await post('Fietsen', 'fietsen', { date: '2026-01-01' })
    setCustomRoles([{ key: 'writer', actions: verbs(POSTS, 'read', 'create', 'update'), fieldRules: { [POSTS]: { excerpt: 'hidden', date: 'read' } } }])
    const check = await checkEntryImport(as(writer), POSTS, csv('title,slug,excerpt,date\nA,a,geheim,\nFietsen!,fietsen,,2026-01-01\nB,b,,2026-02-02\n'))
    expect(check.rows).toEqual([
      { row: 2, action: 'error', issues: [expect.objectContaining({ field: 'excerpt', key: 'entries.errors.fieldHidden' })] },
      { row: 3, action: 'error', issues: [expect.objectContaining({ field: 'excerpt', key: 'entries.errors.fieldHidden' })] },
      { row: 4, action: 'error', issues: expect.arrayContaining([expect.objectContaining({ field: 'date', key: 'entries.errors.fieldReadOnly' })]) }
    ])
    const ok = await checkEntryImport(as(writer), POSTS, csv('title,slug\nFietsen!,fietsen\n'))
    expect(ok.rows).toEqual([{ row: 2, action: 'update', entry: { id: fietsen.id, title: 'Fietsen' }, title: 'Fietsen!' }])
  })

  it('refuses a slug an entry in the trash keeps, naming the trash, and a unique value twice in the file', async () => {
    const fietsen = await post('Fietsen', 'fietsen')
    await deleteEntry(as(), POSTS, fietsen.id)
    const check = await checkEntryImport(as(), POSTS, csv('title,slug\nFietsen,fietsen\nEen,een\nNog een,een\n'))
    expect(check.rows).toEqual([
      { row: 2, action: 'error', issues: [expect.objectContaining({ field: 'slug', key: 'entries.errors.uniqueInTrash', message: 'A post in the trash already uses this slug. Restore it or delete it forever first.' })] },
      { row: 3, action: 'create', title: 'Een' },
      { row: 4, action: 'error', issues: [expect.objectContaining({ field: 'slug', key: 'entries.import.errors.uniqueInFile', params: { row: 3, field: 'slug' } })] }
    ])
    const byId = await checkEntryImport(as(), POSTS, csv(`id,title\n${fietsen.id},Terug\n`))
    expect(byId.rows[0]).toMatchObject({ action: 'error', issues: [{ field: 'id', key: 'entries.import.errors.inTrash' }] })
  })

  it('holds new entries to the entries limit, row by row', async () => {
    await post('Een', 'een')
    setLimits({ entries: 3 })
    const check = await checkEntryImport(as(), POSTS, csv('title,slug\nTwee,twee\nDrie,drie\nVier,vier\nEen!,een\n'))
    expect(check.rows.map(row => row.action)).toEqual(['create', 'create', 'error', 'update'])
    expect(check.rows[2]).toMatchObject({ issues: [{ key: 'limits.errors.entries' }] })
  })

  it('refuses a file with errors unless they are skipped, and gives the skipped and failed rows back as CSV', async () => {
    await expect(startEntryImport(as(), POSTS, csv('title,slug\nLeeg,niet een slug\nGoed,goed\n'))).rejects.toMatchObject({ code: 'VALIDATION', key: 'entries.import.errors.rowsWithErrors', params: { count: 1 } })
    await expect(startEntryImport(as(), POSTS, csv('title,slug\nLeeg,niet een slug\n'), { skipErrors: true })).rejects.toMatchObject({ key: 'entries.import.errors.nothingToImport' })
    const started = await startEntryImport(as(), POSTS, csv('title,slug,colour\nLeeg,niet een slug,rood\nGoed,goed,blauw\n"=1+1, ""quoted""",formule,\n'), { skipErrors: true })
    expect(started).toMatchObject({ total: 2, skipped: 1 })
    // Taken meanwhile by an entry now in the trash, so the run's own save refuses its row.
    await deleteEntry(as(), POSTS, (await post('Formule', 'formule')).id)
    await work()
    expect(await getEntryImport(as(), POSTS, started.id)).toMatchObject({ status: 'done', created: 1, skipped: 1, failed: 1 })
    const file = await entryImportProblemsCsv(as(), POSTS, started.id)
    expect(file.startsWith('\uFEFFrow,title,slug,colour,errors\r\n')).toBe(true)
    const lines = file.slice(1).split('\r\n')
    expect(lines[1]).toMatch(/^2,Leeg,niet een slug,rood,"?slug: /)
    expect(lines[2]).toBe(`4,"'=1+1, ""quoted""",formule,,A post in the trash already uses this slug. Restore it or delete it forever first.`)
    // Another member never sees it: what it holds came from someone else's file.
    await expect(getEntryImport(as(writer), POSTS, started.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('lets go of its claim when the worker stops, so the batch goes on at once from where it was', async () => {
    const started = await startEntryImport(as(), POSTS, csv('title,slug\nEen,een\n'))
    const stop = new AbortController()
    stop.abort()
    await expect(runImportBatch(context(systemActor('queue')), { id: started.id, batches: 0 }, stop.signal)).rejects.toBeTruthy()
    const [record] = await test.db.select().from(tables.entryImports).where(eq(tables.entryImports.id, started.id))
    expect(record).toMatchObject({ claimedAt: null, done: 0, status: 'running' })
    await work()
    expect(await getEntryImport(as(), POSTS, started.id)).toMatchObject({ status: 'done', created: 1 })
  })

  it('deletes an import 30 days after it ended, through retention, and never one still running', async () => {
    const DAY_MS = 24 * 60 * 60 * 1000
    const done = await startEntryImport(as(), POSTS, csv('title,slug\nEen,een\n'))
    await work()
    const running = await startEntryImport(as(), POSTS, csv('title,slug\nTwee,twee\n'))
    expect((await purgeExpired(admin(), new Date(Date.now() + 29 * DAY_MS)))['entry-imports']).toBeUndefined()
    expect((await purgeExpired(admin(), new Date(Date.now() + 31 * DAY_MS)))['entry-imports']).toBe(1)
    expect((await test.db.select({ id: tables.entryImports.id }).from(tables.entryImports)).map(row => row.id)).toEqual([running.id])
    await expect(getEntryImport(as(), POSTS, done.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // Adjustable like every other kind.
    await work()
    await updateRetention(admin(), { days: { 'entry-imports': 7 } })
    expect((await purgeExpired(admin(), new Date(Date.now() + 8 * DAY_MS)))['entry-imports']).toBe(1)
  })

  it('saves a long file in batches, each its own job', async () => {
    const rows = Array.from({ length: IMPORT_BATCH + 5 }, (_, i) => `Post ${i},post-${i}`)
    const started = await startEntryImport(as(), POSTS, csv(`title,slug\n${rows.join('\n')}\n`))
    expect((await runQueuedJobs(context(systemActor('queue')))).filter(queue => queue === 'entries.import')).toHaveLength(1)
    expect(await getEntryImport(as(), POSTS, started.id)).toMatchObject({ status: 'running', done: IMPORT_BATCH })
    await work()
    expect(await getEntryImport(as(), POSTS, started.id)).toMatchObject({ status: 'done', done: IMPORT_BATCH + 5, created: IMPORT_BATCH + 5 })
    const [record] = await test.db.select().from(tables.entryImports).where(eq(tables.entryImports.id, started.id))
    expect(record!.rows).toEqual([])
  })
})

import { runQueuedJobs } from '../../../../../kernel/queue/queue.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { and, eq, like } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import type { ErrorCode } from '../../../../../kernel/common.ts'
import { forModule, type ServiceContext } from '../../../../../kernel/context.ts'
import { subscribe, unsubscribe } from '../../../../../kernel/events/index.ts'
import { log } from '../../../../../kernel/log.ts'
import { setCustomRoles } from '../../../../../modules/team/team/shared/roles.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { moduleOwnedData } from '../../../../../kernel/modules/owned-data.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import {
  createEntry,
  deleteEntry,
  getEntry,
  getPublicEntry,
  listEntries,
  listEntryVersions,
  listPublicEntries,
  publishEntry,
  saveEntry
} from '../../../../../modules/content/entries/server/collections.ts'
import { purgeEntry, restoreEntry } from '../../../../../modules/content/entries/server/trash.ts'
import { listTrash } from '../../../../../modules/content/trash/server/trash.ts'
import { createLocalFiles } from '../../../../../modules/media/media/server/files/index.ts'
import { loadEntryProbe, MENU, NOTES, PAGES, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { asTestContext } from '../../../../../test/testing/context.ts'

// Integration tests against Postgres (kernel/db/testing.ts).

const tree = (...nodes: unknown[]) => ({ version: 2, nodes })

describe('the trash (decision 0008 point 14)', () => {
  let test: TestDatabase
  let root: string
  let rebuilds: string[]
  /** The events the changes wrote (decision 0014): what the modules hear in `on`. */
  const eventNames = async () => (await test.owner.select({ name: tables.events.name }).from(tables.events)).map(row => row.name)

  afterAll(() => {
    resetEntryProbe()
    setCustomRoles([])
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test)
    root = await mkdtemp(path.join(tmpdir(), 'shade-trash-'))
    rebuilds = []
  })
  afterEach(async () => {
    await test.drop()
    await rm(root, { recursive: true, force: true })
  })

  const context = (actor: ServiceContext['actor'] = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }): ServiceContext => asTestContext({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    files: createLocalFiles({ root, publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: (reason: string) => void rebuilds.push(reason), flush: async () => {} }
  })
  const admin = () => context()
  /** The worker's rounds: the entries' events reach the rebuild (decision 0014), and paths' moves ask for theirs. */
  const settle = async (ctx: ServiceContext = admin()) => {
    for (let round = 0; round < 6 && (await runQueuedJobs(ctx)).length; round++);
  }

  async function expectCode(promise: Promise<unknown>, code: ErrorCode): Promise<{ message: string, key?: string, issues?: { path: string, message: string }[] }> {
    const error = await promise.then(() => null, (e: unknown) => e)
    expect(error).toMatchObject({ name: 'ShadeError', code })
    return error as never
  }
  const createPage = (title: string, slug: string, content: unknown = tree()) => createEntry(admin(), PAGES, { data: { title, slug, content } })
  const link = (id: string) => ({ kind: 'entry', collection: PAGES, id, newTab: false })
  const auditActions = async (target: string) => (await test.owner.select({ action: tables.auditLog.action }).from(tables.auditLog)
    .where(and(eq(tables.auditLog.targetId, target), like(tables.auditLog.action, '%trash%')))).map(row => row.action)

  it('moves a deleted page to the trash: off every read, unpublished with a rebuild, and back as a draft with its versions', async () => {
    const deleted: string[] = []
    unsubscribe('entries.entry.deleted', 'test.trash')
    subscribe('entries.entry.deleted', 'test.trash', (_ctx, event) => void deleted.push(event.subject.id), { delivery: 'immediate', repair: 'a test: nothing to repair' })
    const page = await createPage('Over ons', 'over-ons')
    await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, title: 'Over ons!' }, baseVersionId: page.meta.latestVersionId })
    await publishEntry(admin(), PAGES, page.id, {})
    const versions = (await listEntryVersions(admin(), PAGES, page.id, {})).total
    await settle()
    rebuilds.length = 0

    await deleteEntry(admin(), PAGES, page.id)
    await settle()
    expect(rebuilds).toEqual(['delete page "Over ons!"'])
    expect(deleted).toEqual([page.id])
    expect(await eventNames()).toContain('entries.entry.deleted')
    await expectCode(getEntry(admin(), PAGES, page.id), 'NOT_FOUND')
    await expectCode(listEntryVersions(admin(), PAGES, page.id, {}), 'NOT_FOUND')
    await expectCode(saveEntry(admin(), PAGES, page.id, { data: page.data, baseVersionId: null }), 'NOT_FOUND')
    await expectCode(publishEntry(admin(), PAGES, page.id, {}), 'NOT_FOUND')
    await expectCode(deleteEntry(admin(), PAGES, page.id), 'NOT_FOUND')
    expect((await listEntries(admin(), PAGES, {})).total).toBe(0)
    expect((await listPublicEntries(admin(), PAGES, {})).total).toBe(0)
    await expectCode(getPublicEntry(admin(), PAGES, 'over-ons'), 'NOT_FOUND')
    expect(await listTrash(admin(), {})).toMatchObject({
      total: 1,
      items: [{ type: 'entry', collection: PAGES, collectionLabel: 'Page', id: page.id, title: 'Over ons!', deletedBy: null }]
    })

    const before = (await eventNames()).length
    const restored = await restoreEntry(admin(), PAGES, page.id)
    expect(restored.meta).toMatchObject({ status: 'draft', publishedVersionId: null, latestVersionId: (await getEntry(admin(), PAGES, page.id)).meta.latestVersionId })
    expect(restored.data.title).toBe('Over ons!')
    expect((await eventNames()).slice(before)).toEqual(['entries.entry.saved'])
    expect((await listEntryVersions(admin(), PAGES, page.id, {})).total).toBe(versions)
    expect((await listTrash(admin(), {})).total).toBe(0)
    await expectCode(restoreEntry(admin(), PAGES, page.id), 'NOT_FOUND')
    expect(await auditActions(page.id)).toEqual([`collections.${PAGES}.trash`, `collections.${PAGES}.untrash`])
  })

  it('keeps a trashed page\'s slug: another page that takes it is refused, naming the trash', async () => {
    const page = await createPage('Contact', 'contact')
    await deleteEntry(admin(), PAGES, page.id)
    const error = await expectCode(createPage('Contact', 'contact'), 'CONFLICT')
    expect(error).toMatchObject({ key: 'entries.errors.uniqueInTrash' })
    expect(error.message).toContain('in the trash')
    // A slug no one has is still taken as before.
    const other = await createPage('Elders', 'elders')
    expect((await expectCode(createPage('Elders', 'elders'), 'CONFLICT')).message).toBe('Another page already uses this slug')
    await restoreEntry(admin(), PAGES, page.id)
    expect((await getEntry(admin(), PAGES, page.id)).data.slug).toBe('contact')
    expect(other.data.slug).toBe('elders')
  })

  it('refuses to trash what live entries use, and to delete forever what anything uses, the trash included', async () => {
    const target = await createPage('Doel', 'doel')
    const linker = await createPage('Wijzer', 'wijzer', tree({ id: 'cta', type: 'component', component: 'cta', props: { link: { kind: 'literal', value: link(target.id) } } }))

    expect((await expectCode(deleteEntry(admin(), PAGES, target.id), 'CONFLICT')).message).toContain('Page "Wijzer"')
    // An entry in the trash never keeps what it uses out of the trash...
    await deleteEntry(admin(), PAGES, linker.id)
    await deleteEntry(admin(), PAGES, target.id)
    // ...but its rows still hold it: deleting that forever waits until it is gone, and restoring it waits for what it uses.
    expect((await expectCode(purgeEntry(admin(), PAGES, target.id), 'CONFLICT')).message).toContain('Page "Wijzer" (in the trash)')
    expect(await expectCode(restoreEntry(admin(), PAGES, linker.id), 'CONFLICT')).toMatchObject({ key: 'entries.errors.usesTrashed' })
    // A save can't link to an entry in the trash either.
    const saving = saveEntry(admin(), MENU, '1', { data: { button: link(target.id) }, baseVersionId: null })
    expect((await expectCode(saving, 'VALIDATION')).issues).toMatchObject([{ path: 'data.button', message: 'The linked page no longer exists' }])

    await purgeEntry(admin(), PAGES, linker.id)
    await purgeEntry(admin(), PAGES, target.id)
    await expectCode(restoreEntry(admin(), PAGES, target.id), 'NOT_FOUND')
    expect(await test.owner.select().from(tables.entryTrash)).toEqual([])
    expect(await auditActions(target.id)).toEqual([`collections.${PAGES}.trash`])
    expect((await test.owner.select({ action: tables.auditLog.action }).from(tables.auditLog).where(eq(tables.auditLog.targetId, target.id))).map(row => row.action)).toContain(`collections.${PAGES}.purge`)
  })

  it('lets the AI move an entry of a collection that says aiDeletes to the trash, never restore or purge it (decision 0010 point 4)', async () => {
    // Over its MCP token, in the context core made for the collection's own module (its own MCP tool), only (decision
    // 0010 point 4).
    const overMcp = context({ id: SYSTEM_ACTOR_ID, role: 'ai', name: 'Bot', token: { kind: 'mcp', actions: [] } })
    const ai = forModule(overMcp, 'entry-probe')
    const note = await createEntry(admin(), NOTES, { data: { title: 'Weg' } })
    // An AI member's data token reaches the data API's delete: refused, as is the AI without its MCP token.
    await expectCode(deleteEntry(context({ id: SYSTEM_ACTOR_ID, role: 'ai', name: 'Bot', token: { kind: 'data', actions: ['collections.entry-probe-notes.read', 'collections.entry-probe-notes.delete'] } }), NOTES, note.id), 'FORBIDDEN')
    await expectCode(deleteEntry(context({ id: SYSTEM_ACTOR_ID, role: 'ai', name: 'Bot' }), NOTES, note.id), 'FORBIDDEN')
    // Another module's tool, or a context no module's (core's tools), is refused: only the owner's tool decides.
    await expectCode(deleteEntry(forModule(overMcp, 'other-plugin'), NOTES, note.id), 'FORBIDDEN')
    await expectCode(deleteEntry(overMcp, NOTES, note.id), 'FORBIDDEN')
    // A module's code can't claim the owner by setting the field: only the mark core made counts.
    await expectCode(deleteEntry({ ...overMcp, plugin: 'entry-probe' } as ServiceContext, NOTES, note.id), 'FORBIDDEN')
    await deleteEntry(ai, NOTES, note.id)
    expect(await auditActions(note.id)).toEqual(['collections.entry-probe-notes.trash'])
    // Out of the trash, or out of SHADE for good, stays a person's.
    await expectCode(restoreEntry(ai, NOTES, note.id), 'FORBIDDEN')
    await expectCode(purgeEntry(ai, NOTES, note.id), 'FORBIDDEN')
    await purgeEntry(admin(), NOTES, note.id)
  })

  it('brings an entry without drafts back live, with a rebuild', async () => {
    const note = await createEntry(admin(), NOTES, { data: { title: 'Notitie' } })
    await settle()
    rebuilds.length = 0
    await deleteEntry(admin(), NOTES, note.id)
    await settle()
    expect((await listPublicEntries(admin(), NOTES, {})).total).toBe(0)
    await restoreEntry(admin(), NOTES, note.id)
    expect((await listPublicEntries(admin(), NOTES, {})).items.map(item => item.id)).toEqual([note.id])
    await settle()
    expect(rebuilds).toEqual(['delete note "Notitie"', 'untrash note "Notitie"'])
  })

  it('backs up and forgets the entries of a plugin in the trash when it is uninstalled', async () => {
    const page = await createPage('Weg', 'weg')
    await deleteEntry(admin(), PAGES, page.id)
    const trash = moduleOwnedData().find(owned => owned.key === 'trash')!
    expect(await trash.backup!(test.db, 'entry-probe')).toMatchObject({ entry_trash: [{ collection: PAGES, entryId: page.id, title: 'Weg' }] })
    expect(await trash.forget(test.db, 'entry-probe')).toEqual({ trash: 1 })
    expect(await test.owner.select().from(tables.entryTrash)).toEqual([])
  })
})

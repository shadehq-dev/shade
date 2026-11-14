import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { and, eq, like } from 'drizzle-orm'
import sharp from 'sharp'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import type { ErrorCode } from '../../../../kernel/common.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { onCoreEvent } from '../../../../kernel/events.ts'
import { log } from '../../../../kernel/log.ts'
import { setCustomRoles } from '../../../../kernel/permissions.ts'
import { trace } from '../../../../kernel/trace.ts'
import { pluginOwnedData } from '../../../../kernel/plugins/owned-data.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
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
} from '../../../../features/entries/server/collections.ts'
import { emptyTrash, listTrash, purgeEntry, restoreEntry } from '../../../../features/entries/server/trash.ts'
import { createLocalFiles } from '../../../../features/media/server/files/index.ts'
import { getMediaUsage, listMedia, uploadMedia } from '../../../../features/media/server/media.ts'
import { deleteMedia, purgeMedia, restoreMedia } from '../../../../features/media/server/trash.ts'
import { purgeExpired, updateRetention } from '../../../../features/retention/server/retention.ts'
import { loadEntryProbe, MENU, NOTES, PAGES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'

// Integration tests against Postgres: skipped unless SHADE_TEST_DATABASE_URL is set (see @shadestack/db/testing).

const DAY_MS = 24 * 60 * 60 * 1000
const tree = (...nodes: unknown[]) => ({ version: 2, nodes })
const photo = async () => new Uint8Array(await sharp({ create: { width: 40, height: 40, channels: 3, background: '#3a7' } }).jpeg().toBuffer())

describe.skipIf(!TEST_DATABASE_URL)('the trash (decision 0005 point 14)', () => {
  let test: TestDatabase
  let root: string
  let rebuilds: string[]
  let hooks: string[]

  afterAll(() => {
    resetEntryProbe()
    setCustomRoles([])
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    root = await mkdtemp(path.join(tmpdir(), 'shade-trash-'))
    rebuilds = []
    hooks = []
  })
  afterEach(async () => {
    await test.drop()
    await rm(root, { recursive: true, force: true })
  })

  const context = (actor: ServiceContext['actor'] = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    files: createLocalFiles({ root, publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: (reason: string) => void rebuilds.push(reason), flush: async () => {} },
    hooks: { run: async (_ctx, name) => void hooks.push(name) }
  })
  const admin = () => context()

  async function expectCode(promise: Promise<unknown>, code: ErrorCode): Promise<{ message: string, key?: string, issues?: { path: string, message: string }[] }> {
    const error = await promise.then(() => null, (e: unknown) => e)
    expect(error).toMatchObject({ name: 'ShadeError', code })
    return error as never
  }
  const createPage = (title: string, slug: string, content: unknown = tree()) => createEntry(admin(), PAGES, { data: { title, slug, content } })
  const link = (id: string) => ({ kind: 'entry', collection: PAGES, id, newTab: false })
  const auditActions = async (target: string) => (await test.db.select({ action: tables.auditLog.action }).from(tables.auditLog)
    .where(and(eq(tables.auditLog.targetId, target), like(tables.auditLog.action, '%trash%')))).map(row => row.action)

  it('moves a deleted page to the trash: off every read, unpublished with a rebuild, and back as a draft with its versions', async () => {
    const deleted: string[] = []
    onCoreEvent('entry.deleted', 'test.trash', (_ctx, { id }) => void deleted.push(id))
    const page = await createPage('Over ons', 'over-ons')
    await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, title: 'Over ons!' }, baseVersionId: page.meta.latestVersionId })
    await publishEntry(admin(), PAGES, page.id, {})
    const versions = (await listEntryVersions(admin(), PAGES, page.id, {})).total
    rebuilds.length = 0

    await deleteEntry(admin(), PAGES, page.id)
    expect(rebuilds).toEqual(['delete page "Over ons!"'])
    expect(deleted).toEqual([page.id])
    expect(hooks).toContain('onEntryDelete')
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

    hooks.length = 0
    const restored = await restoreEntry(admin(), PAGES, page.id)
    expect(restored.meta).toMatchObject({ status: 'draft', publishedVersionId: null, latestVersionId: (await getEntry(admin(), PAGES, page.id)).meta.latestVersionId })
    expect(restored.data.title).toBe('Over ons!')
    expect(hooks).toEqual(['onEntrySave'])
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
    expect(await test.db.select().from(tables.entryTrash)).toEqual([])
    expect(await auditActions(target.id)).toEqual([`collections.${PAGES}.trash`])
    expect((await test.db.select({ action: tables.auditLog.action }).from(tables.auditLog).where(eq(tables.auditLog.targetId, target.id))).map(row => row.action)).toContain(`collections.${PAGES}.purge`)
  })

  it('brings an entry without drafts back live, with a rebuild', async () => {
    const note = await createEntry(admin(), NOTES, { data: { title: 'Notitie' } })
    rebuilds.length = 0
    await deleteEntry(admin(), NOTES, note.id)
    expect((await listPublicEntries(admin(), NOTES, {})).total).toBe(0)
    await restoreEntry(admin(), NOTES, note.id)
    expect((await listPublicEntries(admin(), NOTES, {})).items.map(item => item.id)).toEqual([note.id])
    expect(rebuilds).toEqual(['delete note "Notitie"', 'restore note "Notitie"'])
  })

  it('keeps media used by an entry in the trash from being deleted forever, and lists the trash newest first by type', async () => {
    const image = await uploadMedia(admin(), { filename: 'kantoor.jpg', data: await photo() })
    const page = await createEntry(admin(), PAGES, { data: { title: 'Kantoor', slug: 'kantoor', content: tree(), seo: { image: { mediaId: image.id } } } })
    expect((await expectCode(deleteMedia(admin(), image.id), 'CONFLICT')).message).toContain('Kantoor')
    await deleteEntry(admin(), PAGES, page.id)
    await deleteMedia(admin(), image.id)
    expect((await listMedia(admin(), {})).total).toBe(0)
    await expectCode(getMediaUsage(admin(), image.id), 'NOT_FOUND')
    expect((await expectCode(purgeMedia(admin(), image.id), 'CONFLICT')).message).toContain('Kantoor (in the trash)')

    expect((await listTrash(admin(), {})).items.map(item => item.type)).toEqual(['media', 'entry'])
    expect((await listTrash(admin(), { type: 'entry' })).items.map(item => item.id)).toEqual([page.id])
    expect(await listTrash(admin(), { type: 'media', perPage: 1 })).toMatchObject({ total: 1, items: [{ type: 'media', id: image.id, title: 'kantoor.jpg', collection: null }] })
    expect((await listTrash(admin(), { perPage: 1, page: 2 })).items.map(item => item.id)).toEqual([page.id])

    // Restoring the entry first would refuse: the image it uses is in the trash.
    await expectCode(restoreEntry(admin(), PAGES, page.id), 'CONFLICT')
    await restoreMedia(admin(), image.id)
    await restoreEntry(admin(), PAGES, page.id)
    expect((await getEntry(admin(), PAGES, page.id)).data.seo).toMatchObject({ image: { mediaId: image.id } })
  })

  it('lets only who may delete trash, restore and delete forever, and lists only that', async () => {
    setCustomRoles([{ key: 'pages', actions: [`collections.${PAGES}.read`, `collections.${PAGES}.delete`, 'media.read'] }])
    const pagesOnly = context({ id: SYSTEM_ACTOR_ID, role: 'editor', customRole: 'pages', name: 'Pagina\'s' })
    const reader = context({ id: SYSTEM_ACTOR_ID, role: 'editor', customRole: 'none', name: 'Lezer' })
    const page = await createPage('Weg', 'weg')
    const note = await createEntry(admin(), NOTES, { data: { title: 'Notitie' } })
    const image = await uploadMedia(admin(), { filename: 'weg.jpg', data: await photo() })
    await expectCode(deleteEntry(reader, PAGES, page.id), 'FORBIDDEN')
    await deleteEntry(pagesOnly, PAGES, page.id)
    await deleteEntry(admin(), NOTES, note.id)
    await expectCode(deleteMedia(pagesOnly, image.id), 'FORBIDDEN')
    await deleteMedia(admin(), image.id)

    expect((await listTrash(pagesOnly, {})).items.map(item => item.id)).toEqual([page.id])
    expect((await listTrash(reader, {})).total).toBe(0)
    await expectCode(listTrash(context(null), {}), 'UNAUTHORIZED')
    await expectCode(restoreEntry(reader, PAGES, page.id), 'FORBIDDEN')
    await expectCode(purgeEntry(pagesOnly, NOTES, note.id), 'FORBIDDEN')
    await expectCode(restoreMedia(pagesOnly, image.id), 'FORBIDDEN')

    // Emptying deletes what the team member may delete, and only that.
    expect(await emptyTrash(pagesOnly)).toEqual({ deleted: 1, kept: 0 })
    expect((await listTrash(admin(), {})).items.map(item => item.id).sort()).toEqual([image.id, note.id].sort())
    expect(await emptyTrash(admin())).toEqual({ deleted: 2, kept: 0 })
    expect((await listTrash(admin(), {})).total).toBe(0)
  })

  it('empties the trash of an entry and what only it used, whichever comes first', async () => {
    const target = await createPage('Doel', 'doel')
    const linker = await createPage('Wijzer', 'wijzer', tree({ id: 'cta', type: 'component', component: 'cta', props: { link: { kind: 'literal', value: link(target.id) } } }))
    await deleteEntry(admin(), PAGES, linker.id)
    await deleteEntry(admin(), PAGES, target.id)
    expect(await emptyTrash(admin())).toEqual({ deleted: 2, kept: 0 })
  })

  it('backs up and forgets the entries of a plugin in the trash when it is uninstalled', async () => {
    const page = await createPage('Weg', 'weg')
    await deleteEntry(admin(), PAGES, page.id)
    const trash = pluginOwnedData().find(owned => owned.key === 'trash')!
    expect(await trash.backup!(test.db, 'entry-probe')).toMatchObject({ entry_trash: [{ collection: PAGES, entryId: page.id, title: 'Weg' }] })
    expect(await trash.forget(test.db, 'entry-probe')).toEqual({ trash: 1 })
    expect(await test.db.select().from(tables.entryTrash)).toEqual([])
  })

  it('empties the trash after its period, which admins set under Retention, keeping what is still used', async () => {
    const image = await uploadMedia(admin(), { filename: 'oud.jpg', data: await photo() })
    const target = await createPage('Doel', 'doel')
    const linker = await createPage('Wijzer', 'wijzer', tree({ id: 'cta', type: 'component', component: 'cta', props: { link: { kind: 'literal', value: link(target.id) } } }))
    await deleteEntry(admin(), PAGES, linker.id)
    await deleteEntry(admin(), PAGES, target.id)
    await deleteMedia(admin(), image.id)
    const now = Date.now()

    expect(await purgeExpired(admin(), new Date(now + 29 * DAY_MS))).toEqual({})
    // Both pages go in one run: the one that links first, then the one it linked to.
    expect(await purgeExpired(admin(), new Date(now + 31 * DAY_MS))).toEqual({ trash: 3 })
    expect(await test.db.select().from(tables.entryTrash)).toEqual([])
    expect((await test.db.select().from(tables.mediaOrphans)).map(row => row.storageKey)).toContain(image.storageKey)

    const later = await createPage('Later', 'later')
    await deleteEntry(admin(), PAGES, later.id)
    await updateRetention(admin(), { days: { trash: 7 } })
    expect(await purgeExpired(admin(), new Date(Date.now() + 8 * DAY_MS))).toEqual({ trash: 1 })
    expect(await listTrash(admin(), {})).toMatchObject({ total: 0 })
  })
})

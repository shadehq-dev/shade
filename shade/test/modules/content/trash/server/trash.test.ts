import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import type { ErrorCode } from '../../../../../kernel/common.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { log } from '../../../../../kernel/log.ts'
import { setCustomRoles } from '../../../../../modules/team/team/shared/roles.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { createEntry, deleteEntry, getEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { purgeEntry, restoreEntry } from '../../../../../modules/content/entries/server/trash.ts'
import { emptyTrash, listTrash } from '../../../../../modules/content/trash/server/trash.ts'
import { createLocalFiles } from '../../../../../modules/media/media/server/files/index.ts'
import { getMediaUsage, listMedia, uploadMedia } from '../../../../../modules/media/media/server/media.ts'
import { deleteMedia, purgeExpiredMedia, purgeMedia, restoreMedia } from '../../../../../modules/media/media/server/trash.ts'
import { purgeExpired, updateRetention } from '../../../../../features/retention/server/retention.ts'
import { loadEntryProbe, NOTES, PAGES, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { asTestContext } from '../../../../../test/testing/context.ts'

// Integration tests against Postgres (kernel/db/testing.ts).

const DAY_MS = 24 * 60 * 60 * 1000
const tree = (...nodes: unknown[]) => ({ version: 2, nodes })
const photo = async () => new Uint8Array(await sharp({ create: { width: 40, height: 40, channels: 3, background: '#3a7' } }).jpeg().toBuffer())

describe('the Trash screen and its period (decision 0008 point 14)', () => {
  let test: TestDatabase
  let root: string
  let rebuilds: string[]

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

  async function expectCode(promise: Promise<unknown>, code: ErrorCode): Promise<{ message: string, key?: string, issues?: { path: string, message: string }[] }> {
    const error = await promise.then(() => null, (e: unknown) => e)
    expect(error).toMatchObject({ name: 'ShadeError', code })
    return error as never
  }
  const createPage = (title: string, slug: string, content: unknown = tree()) => createEntry(admin(), PAGES, { data: { title, slug, content } })
  const link = (id: string) => ({ kind: 'entry', collection: PAGES, id, newTab: false })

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

  it('empties the trash after its period, which admins set under Retention, keeping what is still used', async () => {
    const image = await uploadMedia(admin(), { filename: 'oud.jpg', data: await photo() })
    const target = await createPage('Doel', 'doel')
    const linker = await createPage('Wijzer', 'wijzer', tree({ id: 'cta', type: 'component', component: 'cta', props: { link: { kind: 'literal', value: link(target.id) } } }))
    await deleteEntry(admin(), PAGES, linker.id)
    await deleteEntry(admin(), PAGES, target.id)
    await deleteMedia(admin(), image.id)
    const now = Date.now()

    // The changes' events (decision 0014) are kept 7 days, and longer while their deliveries wait (none ran here): the
    // entries' changes keep theirs (search index, path moves, rebuild), the media's do not — the upload's and the
    // trashing's are heard only by the cache, immediately, so both go. The trash is kept 30 days.
    expect(await purgeExpired(admin(), new Date(now + 29 * DAY_MS))).toEqual({ events: 2 })
    // Both pages go in one run: the one that links first, then the one it linked to.
    expect(await purgeExpired(admin(), new Date(now + 31 * DAY_MS))).toEqual({ trash: 3 })
    expect(await test.owner.select().from(tables.entryTrash)).toEqual([])
    expect((await test.owner.select().from(tables.mediaOrphans)).map(row => row.storageKey)).toContain(image.storageKey)

    const later = await createPage('Later', 'later')
    await deleteEntry(admin(), PAGES, later.id)
    await updateRetention(admin(), { days: { trash: 7 } })
    expect(await purgeExpired(admin(), new Date(Date.now() + 8 * DAY_MS))).toEqual({ trash: 1 })
    expect(await listTrash(admin(), {})).toMatchObject({ total: 0 })
  })

  it('deletes expired media in bounded runs, the oldest first, so a large trash is worked off run by run (mess review 4e)', async () => {
    const images = []
    for (const [minutesAgo, name] of [[3, 'een'], [2, 'twee'], [1, 'drie']] as const) {
      const image = await uploadMedia(admin(), { filename: `${name}.jpg`, data: await photo() })
      await deleteMedia(admin(), image.id)
      await test.owner.update(tables.media).set({ deletedAt: new Date(Date.now() - minutesAgo * 60_000) }).where(eq(tables.media.id, image.id))
      images.push(image)
    }
    const later = new Date(Date.now() + DAY_MS)
    expect(await purgeExpiredMedia(test, later, 2)).toBe(2)
    expect((await test.owner.select({ id: tables.media.id }).from(tables.media)).map(row => row.id)).toEqual([images[2]!.id])
    expect(await purgeExpiredMedia(test, later, 2)).toBe(1)
    expect(await test.owner.select().from(tables.media)).toEqual([])
  })
})

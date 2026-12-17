import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { desc } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createLocalFiles } from '../../modules/media/media/server/files/index.ts'
import { forModule, type ServiceContext } from '../../kernel/context.ts'
import { asTestContext } from '../../test/testing/context.ts'
import { moduleActor, type Actor } from '../../kernel/actor.ts'
import { setCustomRoles } from '../../modules/team/team/shared/roles.ts'
import { createTestDatabase, type TestDatabase } from '../../kernel/db/testing.ts'
import { loadEntryProbe, PAGES, POSTS, resetEntryProbe } from '../../test/testing/fixtures/modules/entry-probe/testing.ts'
import * as tables from '../../exports/tables-all.ts'
import { resolveDataSource } from '../../features/data/server/sources.ts'
import { runQueuedJobs } from '../../kernel/queue/queue.ts'
import {
  actAsModule,
  createEntry,
  defineModule,
  deleteEntry,
  getEntry,
  getMedia,
  listEntries,
  listMedia,
  publishEntry,
  saveEntry,
  unpublishEntry,
  uploadMedia,
  type DataSource,
  type ServiceContext as SdkContext,
  type ShadeEvent
} from '../server.ts'
import { log } from '../../kernel/log.ts'
import { trace } from '../../kernel/trace.ts'

/*
 * The SDK's content services (decision 0011) are core's own: a module acting as itself may do exactly what its
 * manifest's `uses` lists, each write is audited with the module's name, and code running for an editor keeps the
 * editor's rights, never the module's on top. The collections are the entry-probe fixture's pages and posts, which it
 * shares with the modules that require it (decision 0012): core's own collections are forms only (decision 0012).
 */

const requires = { 'entry-probe': '^0.1.0' }

/** May do everything with posts; may not read the media library. */
const writer = defineModule({
  name: 'sdk-writer',
  version: '1.0.0',
  description: 'Test only',
  requires,
  uses: ['collections.entry-probe-posts.read', 'collections.entry-probe-posts.create', 'collections.entry-probe-posts.update', 'collections.entry-probe-posts.publish', 'collections.entry-probe-posts.delete']
})
/** Declares nothing. */
const idle = defineModule({ name: 'sdk-idle', version: '1.0.0', description: 'Test only' })
/** May read the media library, and nothing else. */
const viewer = defineModule({ name: 'sdk-viewer', version: '1.0.0', description: 'Test only', uses: ['media.read'] })
/** May upload to the media library, and add, publish and delete pages (decision 0011). */
const publisher = defineModule({
  name: 'sdk-publisher',
  version: '1.0.0',
  description: 'Test only',
  requires,
  uses: ['media.upload', 'collections.entry-probe-pages.create', 'collections.entry-probe-pages.publish', 'collections.entry-probe-pages.delete']
})

/** What the subscriptions below saw and did, by module: which actor they ran as, and what adding a post gave them. */
const heard = new Map<string, { actor: string | undefined, created: string }>()
/** A subscription to `entries.entry.saved` that adds a post of its own for the writer's post. */
const echoSaved = (name: string) => async (ctx: ServiceContext, event: ShadeEvent) => {
  const { collection, entry } = event.data as { collection: string, entry: { data: Record<string, unknown> } | null }
  if (collection !== POSTS || entry?.data.title !== 'Started by the writer') return
  const outcome = await createEntry(ctx, POSTS, { data: { title: `Echo from ${name}`, slug: `echo-${name}` } })
    .then(() => 'created', (error: { code?: string }) => error.code ?? 'error')
  heard.set(name, { actor: ctx.actor?.name, created: outcome })
}
/** Its subscription may add nothing: its `uses` are empty. */
const mute = defineModule({ name: 'sdk-mute', version: '1.0.0', description: 'Test only', capabilities: { subscribe: {} }, on: { 'entries.entry.saved': echoSaved('sdk-mute') } })
/** Its subscription may add posts: its own `uses` say so. */
const echo = defineModule({ name: 'sdk-echo', version: '1.0.0', description: 'Test only', requires, uses: ['collections.entry-probe-posts.create'], capabilities: { subscribe: {} }, on: { 'entries.entry.saved': echoSaved('sdk-echo') } })

/** A data source that lists posts as the context it is given, or as the module itself (`actAsModule`). */
const postsSource = (name: string, own: boolean, collection: string = POSTS): DataSource => ({
  name: `sdk-shelf.${name}`,
  label: 'Posts',
  parameters: [],
  item: [{ kind: 'text', name: 'title', label: 'Title' }],
  resolve: async (ctx: SdkContext) => (await listEntries(own ? actAsModule(ctx) : ctx, collection, {})).items
    .map(entry => ({ id: entry.id, data: { title: entry.data.title, by: (own ? actAsModule(ctx) : ctx).actor?.name }, media: {}, links: {} }))
})
/** May read posts as itself; its data sources show them to whoever may read the site. */
const shelf = defineModule({
  name: 'sdk-shelf',
  version: '1.0.0',
  description: 'Test only',
  requires,
  uses: ['collections.entry-probe-posts.read'],
  dataSources: [postsSource('own', true), postsSource('callers', false), postsSource('pages', true, PAGES)]
})

const photo = async () => new Uint8Array(await sharp({ create: { width: 40, height: 30, channels: 3, background: '#3a7' } }).png().toBuffer())

describe('the plugin SDK’s content services (decision 0011)', () => {
  let test: TestDatabase
  let root: string

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test, { plugins: [writer, idle, viewer, publisher, mute, echo, shelf] })
    root = await mkdtemp(path.join(tmpdir(), 'shade-sdk-content-'))
  })
  afterAll(async () => {
    resetEntryProbe()
    await test.drop()
    await rm(root, { recursive: true, force: true })
  })
  beforeEach(async () => {
    await test.owner.delete(tables.auditLog)
  })

  /** A context as core hands a module's code: `ctx.plugin` set, with this actor. */
  // RS10f: the service ports a raw literal names are registered for the context, not fields of it.
  const context = (actor: Actor, plugin = actor.plugin ?? writer.name): ServiceContext => forModule(asTestContext({
    db: test.db,
    log,
    trace,
    actor,
    via: 'api',
    files: createLocalFiles({ root, publicBaseUrl: 'https://admin.example.test/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} }
  }), plugin)
  const asWriter = () => context(moduleActor(writer.name))
  const asIdle = () => context(moduleActor(idle.name))
  const asViewer = () => context(moduleActor(viewer.name))
  const asPublisher = () => context(moduleActor(publisher.name))
  /** The system, as core's own jobs and the CLI act: no row of `accounts`. */
  const system: Actor = { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'System' }
  const audit = async () => (await test.owner.select().from(tables.auditLog).orderBy(desc(tables.auditLog.createdAt))).map(row => ({ action: row.action, actorId: row.actorId, actorName: row.actorName, actorModule: row.actorModule }))

  it('refuses a plugin’s actor without the grant and allows it with the grant', async () => {
    await expect(listEntries(asIdle(), POSTS, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(createEntry(asIdle(), POSTS, { data: { title: 'No', slug: 'no' } })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await listEntries(asWriter(), POSTS, {})).total).toBe(0)
    // Collections it did not declare stay closed to it.
    await expect(listEntries(asWriter(), PAGES, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('audits every write with the plugin’s name, through core’s own validation', async () => {
    const created = await createEntry(asWriter(), POSTS, { data: { title: 'From a plugin', slug: 'from-a-plugin' } })
    expect((await getEntry(asWriter(), POSTS, created.id)).data.title).toBe('From a plugin')
    const saved = await saveEntry(asWriter(), POSTS, created.id, { data: { title: 'Changed by a plugin', slug: 'from-a-plugin' }, baseVersionId: created.meta.latestVersionId })
    await publishEntry(asWriter(), POSTS, saved.id, {})
    await unpublishEntry(asWriter(), POSTS, saved.id)
    await deleteEntry(asWriter(), POSTS, saved.id)
    const entries = await audit()
    expect(entries.map(entry => entry.action).sort()).toEqual(['collections.entry-probe-posts.create', 'collections.entry-probe-posts.publish', 'collections.entry-probe-posts.trash', 'collections.entry-probe-posts.unpublish', 'collections.entry-probe-posts.update'].sort())
    expect(entries.every(entry => entry.actorId === null && entry.actorName === 'package:sdk-writer' && entry.actorModule === 'sdk-writer')).toBe(true)
    // Core validates what a module writes as it does an editor's.
    await expect(createEntry(asWriter(), POSTS, { data: { title: 'x'.repeat(201), slug: 'too-long' } })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('uploads media as the plugin itself only with media.upload, and reads the library only with media.read', async () => {
    await expect(uploadMedia(asWriter(), { filename: 'chart.png', data: await photo() })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(uploadMedia(asIdle(), { filename: 'chart.png', data: await photo() })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Whoever may upload still can in the module's code: here the system, audited as itself.
    const media = await uploadMedia(context(system), { filename: 'chart.png', data: await photo() })
    expect(await audit()).toEqual([{ action: 'media.upload', actorId: null, actorName: 'System', actorModule: null }])
    // A module whose uses list media.upload uploads as itself, audited with its name and no account.
    await test.owner.delete(tables.auditLog)
    const own = await uploadMedia(asPublisher(), { filename: 'own.png', data: await photo() })
    expect(await audit()).toEqual([{ action: 'media.upload', actorId: null, actorName: 'package:sdk-publisher', actorModule: 'sdk-publisher' }])
    // Uploading is not looking around the library.
    await expect(getMedia(asPublisher(), own.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listMedia(asWriter(), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getMedia(asWriter(), media.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await listMedia(asViewer(), {})).total).toBe(2)
    expect((await getMedia(asViewer(), media.id)).filename).toBe('chart.png')
    // An editor's context in the same module's code reads it with the editor's own rights.
    const editor = context({ id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Ed' })
    expect((await listMedia(editor, {})).total).toBe(2)
    expect((await getMedia(editor, media.id)).filename).toBe('chart.png')
  })

  it('publishes and deletes pages as the plugin itself only when its uses list them', async () => {
    const page = await createEntry(asPublisher(), PAGES, { data: { title: 'Opening hours', slug: 'opening-hours' } })
    await publishEntry(asPublisher(), PAGES, page.id, {})
    // Another module may not, whatever it may do with posts.
    await expect(unpublishEntry(asWriter(), PAGES, page.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(deleteEntry(asWriter(), PAGES, page.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await unpublishEntry(asPublisher(), PAGES, page.id)
    await deleteEntry(asPublisher(), PAGES, page.id)
    const entries = await audit()
    expect(entries.map(entry => entry.action).sort()).toEqual(['collections.entry-probe-pages.create', 'collections.entry-probe-pages.publish', 'collections.entry-probe-pages.trash', 'collections.entry-probe-pages.unpublish'])
    expect(entries.every(entry => entry.actorName === 'package:sdk-publisher' && entry.actorModule === 'sdk-publisher')).toBe(true)
  })

  it('keeps an editor to their own rights in the plugin’s code: the plugin’s grants never add to them', async () => {
    const post = await createEntry(asWriter(), POSTS, { data: { title: 'Draft', slug: 'draft' } })
    setCustomRoles([{ key: 'writer-only', actions: ['collections.entry-probe-posts.read', 'collections.entry-probe-posts.update'] }])
    try {
      const editor = context({ id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Ed', customRole: 'writer-only' })
      expect((await getEntry(editor, POSTS, post.id)).id).toBe(post.id)
      await expect(publishEntry(editor, POSTS, post.id, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    } finally {
      setCustomRoles([])
    }
  })

  it('lets a data source read with the plugin’s own grants through actAsModule, and with nothing more', async () => {
    await createEntry(asWriter(), POSTS, { data: { title: 'On the shelf', slug: 'on-the-shelf' } })
    // Whoever may read the site, but not the posts (a custom role with content.read only), asks for the source.
    setCustomRoles([{ key: 'site-only', actions: ['content.read'] }])
    try {
      const caller = context({ id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Ed', customRole: 'site-only' }, writer.name)
      // In the caller's own context the source may not read the posts.
      await expect(resolveDataSource(caller, 'sdk-shelf.callers', {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
      // As the module itself it may: its uses list collections.entry-probe-posts.read.
      expect((await resolveDataSource(caller, 'sdk-shelf.own', {})).map(item => item.data)).toContainEqual({ title: 'On the shelf', by: 'package:sdk-shelf' })
      // Only what its uses list: not the pages.
      await expect(resolveDataSource(caller, 'sdk-shelf.pages', {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    } finally {
      setCustomRoles([])
    }
    // Always the module core called, never another one, and only in code core called for a module.
    expect(actAsModule(context(moduleActor(writer.name), idle.name)).actor).toEqual(moduleActor(idle.name))
    expect(() => actAsModule({ ...asWriter(), plugin: undefined })).toThrow('the context SHADE gave')
  })

  it('never lets a plugin’s code pick the plugin actAsModule acts as', async () => {
    const own = context({ id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Ed' }, idle.name)
    // A module naming another one in a context of its own making is refused: through the prototype, or copied.
    expect(() => actAsModule(Object.create(own, { plugin: { value: writer.name } }) as SdkContext)).toThrow('the context SHADE gave')
    expect(() => actAsModule({ ...own, plugin: writer.name })).toThrow('the context SHADE gave')
    expect(() => actAsModule({ ...own })).toThrow('the context SHADE gave')
    expect(() => actAsModule({ db: test.db, actor: null, via: 'api', plugin: writer.name } as unknown as SdkContext)).toThrow('the context SHADE gave')
    // What core made stays the module's own, also when its code derives a context from it (a transaction's).
    expect(actAsModule(own).actor).toEqual(moduleActor(idle.name))
    expect(actAsModule(Object.create(own, { db: { value: test.db } }) as SdkContext).actor).toEqual(moduleActor(idle.name))
    // And the context actAsModule gives is one core made: asking again gives the same module.
    expect(actAsModule(actAsModule(own)).actor).toEqual(moduleActor(idle.name))
  })

  it('runs another plugin’s subscription as that plugin, with its own uses and its own name in the audit log', async () => {
    heard.clear()
    await createEntry(context(moduleActor(writer.name), writer.name), POSTS, { data: { title: 'Started by the writer', slug: 'started-by-the-writer' } })
    // The subscriptions hear it on the worker (decision 0014), each as its own module.
    await runQueuedJobs(context(moduleActor(writer.name), writer.name))
    // The writer may add posts; the mute module's subscription may not, though the writer caused it.
    expect(heard.get('sdk-mute')).toEqual({ actor: 'package:sdk-mute', created: 'FORBIDDEN' })
    expect(heard.get('sdk-echo')).toEqual({ actor: 'package:sdk-echo', created: 'created' })
    const created = (await audit()).filter(entry => entry.action === 'collections.entry-probe-posts.create').map(entry => entry.actorModule).sort()
    expect(created).toEqual(['sdk-echo', 'sdk-writer'])
  })
})

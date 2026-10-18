import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { desc } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createLocalStorage } from '../features/media/server/storage'
import { asPlugin, type ServiceContext } from '../platform/context'
import { pluginActor, type Actor } from '../platform/actor'
import { resetPermissions, setCustomRoles } from '../platform/permissions'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../platform/db/testing'
import { clearCollections } from '../features/entries/shared'
import * as tables from '../exports/tables'
import { loadPlugins } from '../exports/plugins'
import {
  createEntry,
  definePlugin,
  deleteEntry,
  getEntry,
  getMedia,
  listEntries,
  listMedia,
  publishEntry,
  saveEntry,
  unpublishEntry,
  uploadMedia
} from './server'

/*
 * The SDK's content services (decision 0055) are core's own: a plugin acting as itself may do exactly what its
 * manifest's `uses` lists, each write is audited with the plugin's name, and code running for an editor keeps the
 * editor's rights, never the plugin's on top.
 */

/** May do everything with posts and upload media; may not read the media library. */
const writer = definePlugin({
  name: 'sdk-writer',
  version: '1.0.0',
  description: 'Test only',
  uses: ['collections.posts.read', 'collections.posts.create', 'collections.posts.update', 'collections.posts.publish', 'collections.posts.delete', 'media.upload']
})
/** Declares nothing. */
const idle = definePlugin({ name: 'sdk-idle', version: '1.0.0', description: 'Test only' })

const photo = async () => new Uint8Array(await sharp({ create: { width: 40, height: 30, channels: 3, background: '#3a7' } }).png().toBuffer())

describe.skipIf(!TEST_DATABASE_URL)('the plugin SDK’s content services (decision 0055)', () => {
  let test: TestDatabase
  let root: string

  beforeAll(async () => {
    await loadPlugins([writer, idle], { db: undefined as never, migrate: false })
    test = await createTestDatabase()
    root = await mkdtemp(path.join(tmpdir(), 'shade-sdk-content-'))
  })
  afterAll(async () => {
    await loadPlugins([], { db: undefined as never, migrate: false })
    clearCollections()
    resetPermissions()
    await test.drop()
    await rm(root, { recursive: true, force: true })
  })
  beforeEach(async () => {
    await test.db.delete(tables.auditLog)
  })

  /** A context as core hands a plugin's code: `ctx.plugin` set, with this actor. */
  const context = (actor: Actor, plugin = actor.plugin ?? writer.name): ServiceContext => asPlugin({
    db: test.db,
    actor,
    via: 'api',
    storage: createLocalStorage({ root, publicBaseUrl: 'https://cms.example.test/uploads' }),
    deploy: { request: () => {}, flush: async () => {} },
    hooks: { run: async () => {} }
  }, plugin)
  const asWriter = () => context(pluginActor(writer.name))
  const asIdle = () => context(pluginActor(idle.name))
  const audit = async () => (await test.db.select().from(tables.auditLog).orderBy(desc(tables.auditLog.createdAt))).map(row => ({ action: row.action, actorId: row.actorId, actorName: row.actorName }))

  it('refuses a plugin’s actor without the grant and allows it with the grant', async () => {
    await expect(listEntries(asIdle(), 'posts', {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(createEntry(asIdle(), 'posts', { data: { title: 'No', slug: 'no' } })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await listEntries(asWriter(), 'posts', {})).total).toBe(0)
    // Collections it did not declare stay closed to it.
    await expect(listEntries(asWriter(), 'pages', {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('audits every write with the plugin’s name, through core’s own validation', async () => {
    const created = await createEntry(asWriter(), 'posts', { data: { title: 'From a plugin', slug: 'from-a-plugin' } })
    expect((await getEntry(asWriter(), 'posts', created.id)).data.title).toBe('From a plugin')
    const saved = await saveEntry(asWriter(), 'posts', created.id, { data: { title: 'Changed by a plugin', slug: 'from-a-plugin' }, baseVersionId: created.meta.latestVersionId })
    await publishEntry(asWriter(), 'posts', saved.id, {})
    await unpublishEntry(asWriter(), 'posts', saved.id)
    await deleteEntry(asWriter(), 'posts', saved.id)
    const entries = await audit()
    expect(entries.map(entry => entry.action).sort()).toEqual(['collections.posts.create', 'collections.posts.delete', 'collections.posts.publish', 'collections.posts.unpublish', 'collections.posts.update'].sort())
    expect(entries.every(entry => entry.actorId === null && entry.actorName === 'plugin:sdk-writer')).toBe(true)
    // Core validates what a plugin writes as it does an editor's.
    await expect(createEntry(asWriter(), 'posts', { data: { title: 'x'.repeat(201), slug: 'too-long' } })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('uploads media as the plugin, audited with its name, and reads the library only with media.read', async () => {
    const media = await uploadMedia(asWriter(), { filename: 'chart.png', data: await photo() })
    expect(await audit()).toEqual([{ action: 'media.upload', actorId: null, actorName: 'plugin:sdk-writer' }])
    await expect(uploadMedia(asIdle(), { filename: 'chart.png', data: await photo() })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listMedia(asWriter(), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getMedia(asWriter(), media.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // An editor's context in the same plugin's code reads it with the editor's own rights.
    const editor = context({ id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Ed' })
    expect((await listMedia(editor, {})).total).toBe(1)
    expect((await getMedia(editor, media.id)).filename).toBe('chart.png')
  })

  it('keeps an editor to their own rights in the plugin’s code: the plugin’s grants never add to them', async () => {
    const post = await createEntry(asWriter(), 'posts', { data: { title: 'Draft', slug: 'draft' } })
    setCustomRoles([{ key: 'writer-only', actions: ['collections.posts.read', 'collections.posts.update'] }])
    try {
      const editor = context({ id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Ed', customRole: 'writer-only' })
      expect((await getEntry(editor, 'posts', post.id)).id).toBe(post.id)
      await expect(publishEntry(editor, 'posts', post.id, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    } finally {
      setCustomRoles([])
    }
  })
})

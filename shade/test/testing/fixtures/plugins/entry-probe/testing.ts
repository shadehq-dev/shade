// What core's content tests share (decision 0013): the entry-probe fixture's collections registered with the built-in
// ones, the fixture loaded with its migrations (its collections' tables) on a test database, and switched on. Only
// tests import it.
import { fileURLToPath } from 'node:url'
import {
  builtinCollections,
  clearCollections,
  loadPlugins,
  registerCollectionActions,
  registerCollections,
  resetPermissions,
  setPluginSwitch,
  type TestDatabase
} from '@shadestack/plugin-sdk/testing'
import { createEntry, deleteEntry, getEntry, publishEntry, saveEntry, type Entry, type ServiceContext, type ShadePlugin } from '@shadestack/plugin-sdk/server'
import type { CollectionConfig } from '@shadestack/plugin-sdk/shared'
import entryProbe from './plugin.ts'
import { PAGES, probeCollections } from './shared/collections.ts'

export { CARDS, MENU, NOTES, PAGES, POSTS, probeCards, probeCollections, probeMenu, probeNotes, probePages, probePosts } from './shared/collections.ts'

const pluginsDir = fileURLToPath(new URL('..', import.meta.url))

/**
 * Registers the built-in collections and the fixture's (`collections` replaces a fixture collection by its slug, so a
 * test can change one's options), loads the fixture with its migrations on `db` (and the other `plugins`, from the
 * fixtures folder), and switches them on. `extend` adds manifest parts to the fixture (its save or publish checks).
 */
export async function loadEntryProbe(db: TestDatabase['db'], options: { collections?: readonly CollectionConfig[], plugins?: readonly ShadePlugin[], extend?: Partial<ShadePlugin> } = {}): Promise<Awaited<ReturnType<typeof loadPlugins>>> {
  const replaced = new Map((options.collections ?? []).map(collection => [collection.slug, collection]))
  const collections = [...builtinCollections, ...probeCollections.map(collection => replaced.get(collection.slug) ?? collection)]
  clearCollections()
  resetPermissions()
  registerCollections(collections)
  registerCollectionActions(collections)
  const all = [{ ...entryProbe, ...options.extend }, ...(options.plugins ?? [])] as ShadePlugin[]
  const loaded = await loadPlugins(all, { db, migrate: true, pluginsDir })
  setPluginSwitch(loaded.plugins.map(plugin => plugin.name), loaded.plugins.map(plugin => plugin.name))
  return loaded
}

/** Forgets the fixture's collections, permissions and switch (after each test file, or each test). */
export function resetEntryProbe(): void {
  setPluginSwitch([], [])
  clearCollections()
  resetPermissions()
}

/** A page of the fixture as core's tests read it: an entry of `entry-probe-pages` with its status and versions. */
export interface ProbePage {
  id: string
  title: string
  status: Entry['meta']['status']
  publishedVersionId: string | null
  hasUnpublishedChanges: boolean
  /** The newest version (the draft the next save is based on). */
  draft: { id: string } | null
  data: Entry['data']
}

const pageOf = (entry: Entry): ProbePage => ({
  id: entry.id,
  title: String(entry.data.title ?? ''),
  status: entry.meta.status,
  publishedVersionId: entry.meta.publishedVersionId,
  hasUnpublishedChanges: entry.meta.hasUnpublishedChanges,
  draft: entry.meta.latestVersionId ? { id: entry.meta.latestVersionId } : null,
  data: entry.data
})

/** Creates a page (`title`, `slug`, `content`, `seo`) through the collection service. */
export async function createPage(ctx: ServiceContext, data: Record<string, unknown>): Promise<ProbePage> {
  return pageOf(await createEntry(ctx, PAGES, { data }))
}

export async function getPage(ctx: ServiceContext, id: string): Promise<ProbePage> {
  return pageOf(await getEntry(ctx, PAGES, id))
}

export async function publishPage(ctx: ServiceContext, id: string, input: Parameters<typeof publishEntry>[3]): Promise<ProbePage> {
  return pageOf(await publishEntry(ctx, PAGES, id, input))
}

export async function deletePage(ctx: ServiceContext, id: string): Promise<void> {
  await deleteEntry(ctx, PAGES, id)
}

/** Saves new content on a page's draft; returns the new version. */
export async function saveDraft(ctx: ServiceContext, id: string, input: { content: unknown, baseVersionId: string | null, note?: string }): Promise<{ id: string }> {
  const current = await getEntry(ctx, PAGES, id)
  const saved = await saveEntry(ctx, PAGES, id, { data: { ...current.data, content: input.content }, baseVersionId: input.baseVersionId, ...(input.note ? { note: input.note } : {}) })
  return { id: saved.meta.latestVersionId! }
}

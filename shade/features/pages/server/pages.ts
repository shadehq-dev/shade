import { and, asc, count, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm'
import * as z from 'zod'
import type { NodeTree } from '@shadestack/tree'
import { asNodeTree, blockView } from '../../../blocks'
import type { ListQuery, Paginated } from '../../../platform/common'
import type { ServiceContext } from '../../../platform/context'
import { conflict, isShadeError, parseInput, validation } from '../../../platform/errors'
import { onCoreEvent } from '../../../platform/events'
import { assertCan, can } from '../../../platform/permissions'
import { likePattern, pageOf, toIso, toIsoOrNull } from '../../../platform/service-helpers'
import { getCollection, toTranslation } from '../../entries/shared'
import type { Entry, EntryVersion } from '../../entries/shared'
import { createEntry, deleteEntry, getEntry, getEntryVersion, listEntryVersions, publishEntry, restoreEntryVersion, saveEntry, uncheckedEntries, unpublishEntry, registerPublishCheck, registerSaveCheck, pages as pagesTable, pagesVersions } from '../../entries/server'
import { readLanguages } from '../../settings/server'
import { CreatePageInput, PageListQuery, PublishInput, RestoreVersionInput, SaveDraftInput, SavePageLanguageInput, UpdatePageMetaInput, type Page, type PageSeo, type PageSummary, type PageVersion, type PageVersionSummary, type PageWithDraft, type PageSeoPatch } from '../shared/pages'
import './hooks'

/*
 * Pages are the built-in `pages` collection (shade/features/entries/shared/builtin/pages.ts), a collection like any
 * other (cleanup step 4): permissions `collections.pages.*`, written through the collection service, its rules
 * registered as save checks so every route keeps them. These functions are typed views for the page editor and the
 * MCP tools: they map `Entry` ↔ `Page` / `PageWithDraft` / `PageVersion`. Page hooks (`onPageSave`, `onPublish`,
 * `onUnpublish`, `onPageDelete`) are passed on from entries' core events, whichever route made the change.
 *
 * Versioning model (same as every collection with drafts)
 * - The `pages` row is the working copy; each save also inserts an immutable `pages_versions` snapshot and
 *   moves `latest_version_id`. Publishing points `published_version_id` at a snapshot.
 * - `hasUnpublishedChanges` = latestVersionId !== publishedVersionId (and latest is not null).
 * - Optimistic concurrency: writers send the version they started from (`baseVersionId`), compared with
 *   `latest_version_id` under `SELECT … FOR UPDATE` by the collection service.
 * - Title, slug and SEO live in the same snapshots as the content. `updatePageMeta` saves a version too, and
 *   publishes it right away when the page was live without other pending changes (the live site follows).
 */

const PAGES = 'pages'

interface PageData {
  title: string | null
  slug: string | null
  seo: { title: string | null, description: string | null, image: { mediaId: string } | null, noindex: boolean, canonical: string | null }
  content: NodeTree
  templateFor: string | null
  itemPath: string | null
}

function toSeo(seo: PageData['seo']): PageSeo {
  return {
    ...(seo.title ? { title: seo.title } : {}),
    ...(seo.description ? { description: seo.description } : {}),
    image: seo.image,
    noindex: seo.noindex,
    ...(seo.canonical ? { canonical: seo.canonical } : {})
  }
}

function fromSeo(seo: PageSeoPatch | Partial<PageSeo> | undefined, base?: PageData['seo']): PageData['seo'] {
  const current = base ?? { title: null, description: null, image: null, noindex: false, canonical: null }
  if (!seo) return current
  return {
    title: 'title' in seo ? seo.title ?? null : current.title,
    description: 'description' in seo ? seo.description ?? null : current.description,
    image: 'image' in seo ? seo.image ?? null : current.image,
    noindex: seo.noindex ?? current.noindex,
    canonical: 'canonical' in seo ? seo.canonical ?? null : current.canonical
  }
}

function toPage(entry: Entry): Page {
  const data = entry.data as unknown as PageData
  return {
    id: entry.id,
    slug: data.slug ?? '',
    title: data.title ?? '',
    status: entry.meta.status,
    seo: toSeo(data.seo),
    template: data.templateFor ? { collection: data.templateFor, path: data.itemPath ?? '' } : null,
    publishedVersionId: entry.meta.publishedVersionId,
    latestVersionId: entry.meta.latestVersionId,
    publishedAt: entry.meta.publishedAt,
    createdAt: entry.meta.createdAt,
    updatedAt: entry.meta.updatedAt
  }
}

function toVersion(version: EntryVersion): PageVersion {
  return {
    id: version.id,
    pageId: version.entryId,
    content: asNodeTree((version.data as unknown as PageData).content),
    data: version.data,
    authorId: version.authorId,
    authorName: version.authorName,
    note: version.note,
    createdAt: version.createdAt
  }
}

async function withDraft(ctx: ServiceContext, entry: Entry): Promise<PageWithDraft> {
  const draft = entry.meta.latestVersionId
    ? toVersion(await uncheckedEntries.getVersion(ctx, PAGES, entry.id, entry.meta.latestVersionId))
    : null
  return { ...toPage(entry), draft, hasUnpublishedChanges: entry.meta.hasUnpublishedChanges }
}

/** The query as routes and MCP pass it: already parsed, so `hasUnpublishedChanges` is a boolean, not a string. */
const ParsedPageListQuery = PageListQuery.extend({ hasUnpublishedChanges: z.boolean().optional() })
export type PageListOptions = z.input<typeof ParsedPageListQuery>

const SORTS = { title: pagesTable.title, slug: pagesTable.slug, updatedAt: pagesTable.updatedAt } as const

/**
 * Lists pages for the admin table.
 * - Permission: `collections.pages.read`.
 * - Filters: `status`, `hasUnpublishedChanges`, `search` (title or slug, ILIKE).
 * - Sort: `sort` ∈ title | slug | updatedAt (default updatedAt), `order`. Paginated.
 * - Includes `hasUnpublishedChanges` per row (computed in SQL).
 */
export async function listPages(ctx: ServiceContext, query: PageListOptions): Promise<Paginated<PageSummary>> {
  assertCan(ctx.actor, 'collections.pages.read')
  const parsed = parseInput(ParsedPageListQuery, query)
  const p = pagesTable
  const unpublished = sql<boolean>`(${p.latestVersionId} is not null and ${p.latestVersionId} is distinct from ${p.publishedVersionId})`
  const conditions: (SQL | undefined)[] = []
  if (parsed.status) conditions.push(eq(p.status, parsed.status))
  if (parsed.hasUnpublishedChanges !== undefined) conditions.push(parsed.hasUnpublishedChanges ? unpublished : sql`not ${unpublished}`)
  if (parsed.search) conditions.push(or(ilike(p.title, likePattern(parsed.search)), ilike(p.slug, likePattern(parsed.search))))
  const where = and(...conditions)
  const column = SORTS[parsed.sort as keyof typeof SORTS] ?? p.updatedAt
  const direction = parsed.order === 'asc' ? asc : desc
  const { limit, offset } = pageOf(parsed)

  const [rows, [total]] = await Promise.all([
    ctx.db.select({ page: p, hasUnpublishedChanges: unpublished }).from(p).where(where)
      .orderBy(direction(column), direction(p.id)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(p).where(where)
  ])
  return {
    items: rows.map(({ page, hasUnpublishedChanges }) => ({
      id: page.id,
      slug: page.slug ?? '',
      title: page.title ?? '',
      status: page.status,
      seo: toSeo({ title: page.seoTitle, description: page.seoDescription, image: page.seoImageId ? { mediaId: page.seoImageId } : null, noindex: page.seoNoindex, canonical: page.seoCanonical }),
      template: page.templateFor ? { collection: page.templateFor, path: page.itemPath ?? '' } : null,
      publishedVersionId: page.publishedVersionId,
      latestVersionId: page.latestVersionId,
      publishedAt: toIsoOrNull(page.publishedAt),
      createdAt: toIso(page.createdAt),
      updatedAt: toIso(page.updatedAt),
      hasUnpublishedChanges: !!hasUnpublishedChanges
    })),
    total: total?.value ?? 0,
    page: parsed.page,
    perPage: parsed.perPage
  }
}

/**
 * Loads a page for the editor with its latest version as `draft`.
 * - Permission: `collections.pages.read`. NOT_FOUND for unknown id.
 * - `draft` = the version at `latest_version_id` (with author name), or `null`.
 */
export async function getPage(ctx: ServiceContext, id: string): Promise<PageWithDraft> {
  return withDraft(ctx, await getEntry(ctx, PAGES, id))
}

// ─── the page rules (decision 0048: registered with the collection, so every route keeps them) ──────────────────

/** Paths the site uses itself: a page there would never be shown. */
const RESERVED_SLUGS = new Set(['account', 'preview', 'pagefind', '_astro', '_server-islands'])

registerSaveCheck(PAGES, async (_tx, { data }) => {
  const first = typeof data.slug === 'string' ? data.slug.split('/')[0]! : ''
  return first && RESERVED_SLUGS.has(first) ? [{ path: 'slug', message: `"${first}" is used by the site itself` }] : []
})

/** The path's segments, for comparing addresses: `news/archive` → ['news', 'archive']. */
const segmentsOf = (path: string) => path.split('/').filter(Boolean)

/** Whether one item path contains the other, by whole segments: `news` and `news/archive` do, `news` and `newsletter` not. */
export function itemPathsOverlap(a: string, b: string): boolean {
  const [short, long] = [segmentsOf(a), segmentsOf(b)].sort((x, y) => x.length - y.length) as [string[], string[]]
  return short.length > 0 && short.every((part, index) => long[index] === part)
}

/**
 * Addresses that would collide with others (second architecture review): a page's slug or an item path may not
 * start with a language's code (`/en/…` is that language's site), an item path not with a path the site uses itself,
 * and two item paths may not contain one another (`news` and `news/archive`: the items of one would hide the other's).
 */
registerSaveCheck(PAGES, async (tx, { id, data }) => {
  const issues: { path: string, message: string }[] = []
  const languages = await readLanguages(tx)
  const codes = new Set(languages.others.map(other => other.code))
  const slug = typeof data.slug === 'string' ? segmentsOf(data.slug) : []
  if (slug[0] && codes.has(slug[0])) issues.push({ path: 'slug', message: `"${slug[0]}" is the address of a language of the site` })
  const itemPath = typeof data.templateFor === 'string' && data.templateFor && typeof data.itemPath === 'string' ? segmentsOf(data.itemPath) : []
  if (itemPath[0]) {
    if (codes.has(itemPath[0])) issues.push({ path: 'itemPath', message: `"${itemPath[0]}" is the address of a language of the site` })
    else if (RESERVED_SLUGS.has(itemPath[0])) issues.push({ path: 'itemPath', message: `"${itemPath[0]}" is used by the site itself` })
    else {
      const others = await tx.select({ title: pagesTable.title, itemPath: pagesTable.itemPath }).from(pagesTable)
        .where(and(sql`${pagesTable.templateFor} IS NOT NULL`, sql`${pagesTable.itemPath} IS NOT NULL`, id ? sql`${pagesTable.id} <> ${id}` : undefined))
      const clash = others.find(other => itemPathsOverlap(other.itemPath ?? '', data.itemPath as string))
      if (clash) issues.push({ path: 'itemPath', message: `The items of "${clash.title}" are at "${clash.itemPath}": item paths may not contain one another` })
    }
  }
  return issues
})

/**
 * An item template is for a collection with item pages (VALIDATION otherwise), and each collection has one
 * template (CONFLICT when another page already is).
 */
registerSaveCheck(PAGES, async (tx, { id, data }) => {
  const collection = typeof data.templateFor === 'string' && data.templateFor ? data.templateFor : null
  if (!collection) return []
  if (!getCollection(collection)?.itemPages) return [{ path: 'templateFor', message: `"${collection}" has no item pages` }]
  const [other] = await tx.select({ id: pagesTable.id, title: pagesTable.title }).from(pagesTable)
    .where(and(eq(pagesTable.templateFor, collection), id ? sql`${pagesTable.id} <> ${id}` : undefined)).limit(1)
  if (other) throw conflict(`"${other.title}" is already the template for these items`)
  return []
})

/**
 * And among the live pages: a page that stopped being the template in a draft is still the live one until that draft
 * is published, so another page may not go live as a second template for the same items.
 */
registerPublishCheck(PAGES, async (tx, { id, data }) => {
  const collection = typeof data.templateFor === 'string' && data.templateFor ? data.templateFor : null
  if (!collection) return []
  const [other] = await tx.select({ title: pagesVersions.title }).from(pagesTable)
    .innerJoin(pagesVersions, eq(pagesTable.publishedVersionId, pagesVersions.id))
    .where(and(eq(pagesVersions.templateFor, collection), sql`${pagesTable.id} <> ${id}`)).limit(1)
  return other ? [{ path: 'data.templateFor', message: `"${other.title}" is the live template for these items: publish its change first` }] : []
})

/** The rules' issues under the page API's own field names (`slug`, `template.collection`), as the editor shows them. */
async function asPageInput<T>(write: Promise<T>): Promise<T> {
  try {
    return await write
  } catch (error) {
    if (!isShadeError(error) || error.code !== 'VALIDATION' || !error.issues) throw error
    const paths: Record<string, string> = { 'data.slug': 'slug', 'data.templateFor': 'template.collection', 'data.itemPath': 'template.path' }
    throw validation(error.message, error.issues.map(issue => ({ ...issue, path: paths[issue.path] ?? issue.path })))
  }
}

// ─── writes ──────────────────────────────────────────────────────────────────────────────────────

/**
 * Creates a page with an initial version.
 * - Permission: `collections.pages.create`. Validated with `CreatePageInput`; content goes through
 *   `validateBlocksValue` (by the collection service; stored as a node tree, decision 0058). CONFLICT when the slug is
 *   taken; VALIDATION for a path the site uses itself (the page rules above).
 * - SEO = defaults merged with `input.seo`. Status `draft`. Note "Created". Audited by the collection service.
 */
export async function createPage(ctx: ServiceContext, input: z.input<typeof CreatePageInput>): Promise<PageWithDraft> {
  const { title, slug, seo, content } = parseInput(CreatePageInput, input)
  return withDraft(ctx, await asPageInput(createEntry(ctx, PAGES, { data: { title, slug, seo: fromSeo(seo), content } })))
}

/**
 * Updates title, slug, SEO or the item template.
 * - Permission: `collections.pages.update`. NOT_FOUND / CONFLICT (slug taken, template taken).
 * - `seo` is merged into the existing SEO object.
 * - Saved as a new version (note "Updated page settings"). When the page was live without other pending changes,
 *   that version is published right away (when the caller has `collections.pages.publish`, with its deploy), so the
 *   live site follows; otherwise the change goes live with the next publish. Once live, a moved page's old path redirects to the new
 *   one (the moved-address check on `entry.published`).
 */
export async function updatePageMeta(ctx: ServiceContext, id: string, input: z.input<typeof UpdatePageMetaInput>): Promise<Page> {
  const changes = parseInput(UpdatePageMetaInput, input)
  const current = await getEntry(ctx, PAGES, id)
  const data = current.data as unknown as PageData
  const next: PageData = {
    ...data,
    title: changes.title ?? data.title,
    slug: changes.slug ?? data.slug,
    seo: fromSeo(changes.seo, data.seo),
    ...(changes.template !== undefined ? { templateFor: changes.template?.collection ?? null, itemPath: changes.template?.path ?? null } : {})
  }
  // Decided before saving: someone who may update but not publish saves, and the change waits for a publish, instead
  // of a refusal after the save went through.
  const liveAndClean = current.meta.status === 'published' && !current.meta.hasUnpublishedChanges && can(ctx.actor, 'collections.pages.publish')
  let saved = await asPageInput(saveEntry(ctx, PAGES, current.id, {
    data: next as unknown as Record<string, unknown>,
    baseVersionId: current.meta.latestVersionId,
    note: data.slug !== next.slug && current.meta.status === 'published' ? `Updated page settings (slug was "${data.slug}")` : 'Updated page settings'
  }))
  if (saved.meta.latestVersionId === current.meta.latestVersionId) return toPage(saved)
  if (liveAndClean) saved = await publishEntry(ctx, PAGES, current.id, { versionId: saved.meta.latestVersionId! })
  return toPage(saved)
}

/**
 * Saves the editor's content as a new version.
 * - Permission: `collections.pages.update`. Validated with `SaveDraftInput`; the collection service runs
 *   `validateBlocksValue`.
 * - CONFLICT "This page was changed by someone else…" when `latest_version_id` ≠ `input.baseVersionId`.
 * - Unchanged content → the latest version is returned without inserting (autosave must not flood history).
 * - Never touches the published version: the live site is unaffected. Audited by the collection service
 *   (with the version id, so AI edits are traceable).
 */
export async function saveDraft(ctx: ServiceContext, id: string, input: z.input<typeof SaveDraftInput>): Promise<PageVersion> {
  const { content, baseVersionId, note } = parseInput(SaveDraftInput, input)
  const current = await getEntry(ctx, PAGES, id)
  const saved = await saveEntry(ctx, PAGES, current.id, {
    data: { ...current.data, content },
    baseVersionId,
    ...(note ? { note } : {})
  })
  return toVersion(await uncheckedEntries.getVersion(ctx, PAGES, saved.id, saved.meta.latestVersionId!))
}

/**
 * Saves the text of another language (decision 0015; the editor's language autosave).
 * - Permission: `collections.pages.update`. The entries service's language save: only translatable fields, the
 *   same conflict guard as `saveDraft`.
 */
export async function savePageLanguage(ctx: ServiceContext, id: string, input: z.input<typeof SavePageLanguageInput>): Promise<Entry> {
  return saveEntry(ctx, PAGES, id, parseInput(SavePageLanguageInput, input))
}

/**
 * Publishes a version (default: latest).
 * - Permission: `collections.pages.publish`. NOT_FOUND for unknown page or a `versionId` of another page.
 * - The collection service re-validates the version (blocks, required fields), checks every reference and the
 *   alt-text rule, sets `published_version_id`/`status`/`published_at`, audits and requests the deploy.
 * - A page whose path changed redirects from its old path (301, decision 0012), in every language; a path that is
 *   a page again loses its redirect (the moved-address check on `entry.published`).
 */
export async function publishPage(ctx: ServiceContext, id: string, input: z.input<typeof PublishInput>): Promise<Page> {
  const { versionId, note } = parseInput(PublishInput, input)
  // The note goes with the publish entry in the audit log (decision 18).
  return toPage(await publishEntry(ctx, PAGES, id, { ...(versionId ? { versionId } : {}), ...(note ? { note } : {}) }))
}

/**
 * Takes a page off the site. Versions are kept.
 * - Permission: `collections.pages.publish`. NOT_FOUND. Idempotent: a page that is not published is returned
 *   unchanged (no deploy, no audit, no hooks).
 */
export async function unpublishPage(ctx: ServiceContext, id: string): Promise<Page> {
  return toPage(await unpublishEntry(ctx, PAGES, id))
}

/**
 * Deletes a page and (by cascade) all its versions.
 * - Permission: `collections.pages.delete`. NOT_FOUND.
 * - CONFLICT when other pages, the navigation or the footer link to it (fields or block trees, in latest or
 *   published content), listing them — checked by the collection service, which also audits and deploys when it
 *   was published.
 */
export async function deletePage(ctx: ServiceContext, id: string): Promise<void> {
  await deleteEntry(ctx, PAGES, id)
}

// ─── versions ────────────────────────────────────────────────────────────────────────────────────

/**
 * Version history, newest first, without content.
 * - Permission: `collections.pages.read`. NOT_FOUND for unknown page. Paginated with `query`.
 * - `isPublished` marks the currently published version. Author names joined.
 */
export async function listPageVersions(
  ctx: ServiceContext,
  pageId: string,
  query: z.input<typeof ListQuery>
): Promise<Paginated<PageVersionSummary>> {
  const result = await listEntryVersions(ctx, PAGES, pageId, query)
  return {
    ...result,
    items: result.items.map(version => ({
      id: version.id,
      pageId: version.entryId,
      authorId: version.authorId,
      authorName: version.authorName,
      note: version.note,
      createdAt: version.createdAt,
      isPublished: version.isPublished
    }))
  }
}

/**
 * One version with content (history preview and comparison, AI change review).
 * - Permission: `collections.pages.read`. NOT_FOUND unless the version belongs to `pageId`.
 * - `locale`: block text in that language (falling back where it is not translated); default language without it.
 */
export async function getPageVersion(ctx: ServiceContext, pageId: string, versionId: string, options: { locale?: string } = {}): Promise<PageVersion> {
  return toVersion(await getEntryVersion(ctx, PAGES, pageId, versionId, options))
}

/**
 * Restores an old version by **copying** it into a new version (history is never rewritten).
 * - Permission: `collections.pages.update`. NOT_FOUND unless the version belongs to `pageId`.
 * - Same CONFLICT guard as `saveDraft` with `input.baseVersionId`. Re-validated against today's blocks.
 * - Note `Restored from <date> (<author>)`; `latest_version_id` moves. Does not publish. Audited with `restoredFrom`.
 */
export async function restorePageVersion(
  ctx: ServiceContext,
  pageId: string,
  versionId: string,
  input: z.input<typeof RestoreVersionInput>
): Promise<PageVersion> {
  const { baseVersionId } = parseInput(RestoreVersionInput, input)
  const entry = await restoreEntryVersion(ctx, PAGES, pageId, versionId, { baseVersionId })
  return toVersion(await uncheckedEntries.getVersion(ctx, PAGES, entry.id, entry.meta.latestVersionId!))
}

// ─── languages ───────────────────────────────────────────────────────────────────────────────────

/** A page draft's content in another language, with the paths of text that still shows the default language's. */
export async function getPageDraftIn(ctx: ServiceContext, id: string, locale: string): Promise<{ content: NodeTree, missing: string[] }> {
  const entry = await getEntry(ctx, PAGES, id, { locale })
  return { content: asNodeTree(entry.data.content), missing: entry.meta.missing ?? [] }
}

/**
 * Translates the text of one block in a page draft (decision 0015; the AI's `translate_block`). Permission
 * `collections.pages.update`. Only text props (strings, and repeater items' texts) are taken; the other languages
 * and blocks keep their translations. VALIDATION for the default language, an unknown language or block; CONFLICT
 * when the page changed since it was read (`baseVersionId`).
 */
export async function translatePageBlock(
  ctx: ServiceContext,
  id: string,
  input: { locale: string, blockId: string, props: Record<string, unknown>, baseVersionId?: string | null, note?: string }
): Promise<PageVersion> {
  assertCan(ctx.actor, 'collections.pages.update')
  const languages = await readLanguages(ctx.db)
  if (input.locale === languages.default || !languages.others.some(other => other.code === input.locale)) {
    throw validation('Invalid input', [{ path: 'locale', message: 'One of the site\'s other languages' }])
  }
  const entry = await getEntry(ctx, PAGES, id, { locale: input.locale })
  // In the block view: translations are by block id (decision 0058 keeps them so).
  const loaded = { ...structuredClone(entry.data), content: blockView(entry.data.content) }
  const data = structuredClone(loaded)
  let found = false
  const walk = (nodes: ReturnType<typeof blockView>) => {
    for (const node of nodes) {
      if (node.id === input.blockId) {
        found = true
        for (const [name, value] of Object.entries(input.props)) {
          if (typeof value === 'string' || Array.isArray(value)) (node.props as Record<string, unknown>)[name] = value
        }
      }
      if (node.children) walk(node.children)
    }
  }
  walk(data.content as ReturnType<typeof blockView>)
  if (!found) throw validation('Invalid input', [{ path: 'blockId', message: 'No such block on this page' }])
  const fields = getCollection(PAGES)?.fields ?? []
  const saved = await saveEntry(ctx, PAGES, id, {
    data: toTranslation(fields, data, loaded, new Set(entry.meta.missing ?? [])),
    baseVersionId: input.baseVersionId === undefined ? entry.meta.latestVersionId ?? null : input.baseVersionId,
    locale: input.locale,
    ...(input.note ? { note: input.note } : {})
  })
  return toVersion(await uncheckedEntries.getVersionIn(ctx, PAGES, id, saved.meta.latestVersionId!, input.locale))
}

// ─── page hooks (decision 0048: entries says what happened; pages passes it on to plugins as page hooks) ──────────

onCoreEvent('entry.saved', async (ctx, { collection, entry }) => {
  if (collection !== PAGES || entry.meta.locale || !entry.meta.latestVersionId) return
  await ctx.hooks.run(ctx, 'onPageSave', { page: toPage(entry), version: toVersion(await uncheckedEntries.getVersion(ctx, PAGES, entry.id, entry.meta.latestVersionId)) })
})

onCoreEvent('entry.published', async (ctx, { collection, entry }) => {
  if (collection !== PAGES) return
  await ctx.hooks.run(ctx, 'onPublish', { page: toPage(entry), version: toVersion(await uncheckedEntries.getVersion(ctx, PAGES, entry.id, entry.meta.publishedVersionId!)) })
})

onCoreEvent('entry.unpublished', async (ctx, { collection, entry }) => {
  if (collection === PAGES) await ctx.hooks.run(ctx, 'onUnpublish', { page: toPage(entry) })
})

onCoreEvent('entry.deleted', async (ctx, { collection, id, data }) => {
  if (collection === PAGES) await ctx.hooks.run(ctx, 'onPageDelete', { pageId: id, slug: String(data.slug ?? ''), title: String(data.title ?? '') })
})

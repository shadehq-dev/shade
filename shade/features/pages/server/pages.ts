import { tables } from '../../../platform/db'
import type { BlockTree } from '../../../blocks/types'
import type { Entry, EntryVersion } from '../../entries/shared/entries'
import { CreatePageInput, PageListQuery, PublishInput, RestoreVersionInput, SaveDraftInput, SavePageLanguageInput, UpdatePageMetaInput, type Page, type PageSeo, type PageSummary, type PageVersion, type PageVersionSummary, type PageWithDraft, type PublishedPage, type PublishedSlug, type PageSeoPatch } from '../shared/pages'
import type { ListQuery, Paginated } from '../../../platform/common'
import { and, asc, count, desc, eq, ilike, isNotNull, or, sql, type SQL } from 'drizzle-orm'
import * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import { conflict, notFound, parseInput, validation } from '../../../platform/errors'
import { getCollection } from '../../entries/shared'
import { toTranslation } from '../../entries/shared/translation'
import { readLanguages } from '../../settings/server/settings'
import { assertCan } from '../../../platform/permissions'
import { likePattern, pageOf, toIso, toIsoOrNull } from '../../../platform/service-helpers'
import { uncheckedEntries } from '../../entries/server/collections'
import { recordAudit } from '../../audit/server/audit'
import { clearRedirect, pagePath, putRedirect } from '../../redirects/server/redirects'
import { followPublicPaths } from '../../redirects/server/paths'
import './hooks'

/*
 * Pages are the built-in `pages` collection (shade/features/entries/shared/builtin/pages.ts). These functions
 * are typed facades over services/collections.ts for the page editor, the MCP tools and the public API:
 * they map `Entry` ↔ `Page` / `PageWithDraft` / `PageVersion` and add the page-specific rules documented on
 * each function. Permissions stay `pages.*` (not `collections.pages.*`): checked here first, then the
 * collection service is called through `uncheckedEntries` (no second permission check, no entry hooks: the
 * facade runs those itself with the caller's context).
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
  content: BlockTree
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
    content: (version.data as unknown as PageData).content,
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

const SORTS = { title: tables.pages.title, slug: tables.pages.slug, updatedAt: tables.pages.updatedAt } as const

/**
 * Lists pages for the admin table.
 * - Permission: `pages.read`.
 * - Filters: `status`, `hasUnpublishedChanges`, `search` (title or slug, ILIKE).
 * - Sort: `sort` ∈ title | slug | updatedAt (default updatedAt), `order`. Paginated.
 * - Includes `hasUnpublishedChanges` per row (computed in SQL).
 */
export async function listPages(ctx: ServiceContext, query: PageListOptions): Promise<Paginated<PageSummary>> {
  assertCan(ctx.actor, 'pages.read')
  const parsed = parseInput(ParsedPageListQuery, query)
  const p = tables.pages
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
 * - Permission: `pages.read`. NOT_FOUND for unknown id.
 * - `draft` = the version at `latest_version_id` (with author name), or `null`.
 */
export async function getPage(ctx: ServiceContext, id: string): Promise<PageWithDraft> {
  assertCan(ctx.actor, 'pages.read')
  return withDraft(ctx, await uncheckedEntries.get(ctx, PAGES, id))
}

/**
 * Creates a page with an initial version.
 * - Permission: `pages.create`. Validated with `CreatePageInput`; content goes through `validateBlockTree`
 *   (by the collection service). CONFLICT when the slug is taken.
 * - SEO = defaults merged with `input.seo`. Status `draft`. Note "Created". Audited by the collection service.
 * - Hooks `onEntrySave` and `onPageSave` after commit.
 */
/** Paths the site uses itself: a page there would never be shown. */
const RESERVED_SLUGS = new Set(['account', 'preview', 'pagefind', '_astro', '_server-islands'])

function assertSlugFree(slug: string | undefined): void {
  if (slug && RESERVED_SLUGS.has(slug.split('/')[0]!)) throw validation('Invalid input', [{ path: 'slug', message: `"${slug.split('/')[0]}" is used by the site itself` }])
}

export async function createPage(ctx: ServiceContext, input: z.input<typeof CreatePageInput>): Promise<PageWithDraft> {
  assertCan(ctx.actor, 'pages.create')
  const { title, slug, seo, content } = parseInput(CreatePageInput, input)
  assertSlugFree(slug)
  const entry = await uncheckedEntries.create(ctx, PAGES, { data: { title, slug, seo: fromSeo(seo), content } })
  const page = await withDraft(ctx, entry)
  await ctx.hooks.run(ctx, 'onEntrySave', { collection: PAGES, entry })
  if (page.draft) await ctx.hooks.run(ctx, 'onPageSave', { page, version: page.draft })
  return page
}

/**
 * Updates title, slug or SEO.
 * - Permission: `pages.update`. NOT_FOUND / CONFLICT (slug taken).
 * - `seo` is merged into the existing SEO object.
 * - Saved as a new version (note "Updated page settings"). When the page was live without other pending changes,
 *   that version is published right away (with its deploy), so the live site follows; otherwise the change goes
 *   live with the next publish. A changed slug of a published page is recorded in the audit (`previousSlug`), and
 *   once live, its old path redirects to the new one.
 */
export async function updatePageMeta(ctx: ServiceContext, id: string, input: z.input<typeof UpdatePageMetaInput>): Promise<Page> {
  assertCan(ctx.actor, 'pages.update')
  const changes = parseInput(UpdatePageMetaInput, input)
  const current = await uncheckedEntries.get(ctx, PAGES, id)
  const data = current.data as unknown as PageData
  assertSlugFree(changes.slug)
  if (changes.template) await assertTemplateFree(ctx, current.id, changes.template.collection)
  const next: PageData = {
    ...data,
    title: changes.title ?? data.title,
    slug: changes.slug ?? data.slug,
    seo: fromSeo(changes.seo, data.seo),
    ...(changes.template !== undefined ? { templateFor: changes.template?.collection ?? null, itemPath: changes.template?.path ?? null } : {})
  }
  const liveAndClean = current.meta.status === 'published' && !current.meta.hasUnpublishedChanges
  let saved = await uncheckedEntries.save(ctx, PAGES, current.id, {
    data: next as unknown as Record<string, unknown>,
    baseVersionId: current.meta.latestVersionId,
    note: data.slug !== next.slug && current.meta.status === 'published' ? `Updated page settings (slug was "${data.slug}")` : 'Updated page settings'
  })
  if (saved.meta.latestVersionId === current.meta.latestVersionId) return toPage(saved)
  if (liveAndClean) {
    assertCan(ctx.actor, 'pages.publish')
    const previousSlug = await liveSlug(ctx, current)
    saved = await uncheckedEntries.publish(ctx, PAGES, current.id, { versionId: saved.meta.latestVersionId! })
    await followRename(ctx, toPage(saved), previousSlug)
    await followPublicPaths(ctx)
  }
  await ctx.hooks.run(ctx, 'onEntrySave', { collection: PAGES, entry: saved })
  return toPage(saved)
}

/**
 * An item template is for a collection with item pages (VALIDATION otherwise), and each collection has one
 * template (CONFLICT when another page already is).
 */
async function assertTemplateFree(ctx: ServiceContext, pageId: string, collection: string): Promise<void> {
  if (!getCollection(collection)?.itemPages) {
    throw validation('Invalid input', [{ path: 'template.collection', message: `"${collection}" has no item pages` }])
  }
  const [other] = await ctx.db.select({ id: tables.pages.id, title: tables.pages.title }).from(tables.pages)
    .where(and(eq(tables.pages.templateFor, collection), sql`${tables.pages.id} <> ${pageId}`)).limit(1)
  if (other) throw conflict(`"${other.title}" is already the template for these items`)
}

/** The slug a page has on the live site, or null when it is not published. */
async function liveSlug(ctx: ServiceContext, entry: Entry): Promise<string | null> {
  if (!entry.meta.publishedVersionId) return null
  return ((await uncheckedEntries.getVersion(ctx, PAGES, entry.id, entry.meta.publishedVersionId)).data.slug as string | null) ?? ''
}

/**
 * After a page went live at `slug`: its path keeps no redirect, and when it was live at another path before,
 * that path redirects to the new one (301, decision 0012).
 */
async function followRename(ctx: ServiceContext, page: Page, previousSlug: string | null): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    const path = pagePath(page.slug)
    await clearRedirect(tx, path)
    if (previousSlug === null || previousSlug === page.slug) return
    const from = pagePath(previousSlug)
    const redirect = await putRedirect(tx, ctx, { from, to: path, status: 301, source: 'page', note: page.title })
    await recordAudit(tx, ctx, { action: 'redirects.manage', targetType: 'redirect', targetId: redirect.id, summary: `Redirected ${from} to ${path} (page renamed)`, meta: { pageId: page.id } })
  })
}

/**
 * Saves the editor's content as a new version.
 * - Permission: `pages.update`. Validated with `SaveDraftInput`; the collection service runs `validateBlockTree`.
 * - CONFLICT "This page was changed by someone else…" when `latest_version_id` ≠ `input.baseVersionId`.
 * - Unchanged content → the latest version is returned without inserting (autosave must not flood history).
 * - Never touches the published version: the live site is unaffected. Audited by the collection service
 *   (with the version id, so AI edits are traceable).
 * - After commit (when a version was inserted): hooks `onEntrySave` and `onPageSave`.
 */
export async function saveDraft(ctx: ServiceContext, id: string, input: z.input<typeof SaveDraftInput>): Promise<PageVersion> {
  assertCan(ctx.actor, 'pages.update')
  const { content, baseVersionId, note } = parseInput(SaveDraftInput, input)
  const current = await uncheckedEntries.get(ctx, PAGES, id)
  const saved = await uncheckedEntries.save(ctx, PAGES, current.id, {
    data: { ...current.data, content },
    baseVersionId,
    ...(note ? { note } : {})
  })
  const version = toVersion(await uncheckedEntries.getVersion(ctx, PAGES, saved.id, saved.meta.latestVersionId!))
  if (saved.meta.latestVersionId !== current.meta.latestVersionId) {
    await ctx.hooks.run(ctx, 'onEntrySave', { collection: PAGES, entry: saved })
    await ctx.hooks.run(ctx, 'onPageSave', { page: toPage(saved), version })
  }
  return version
}

/**
 * Saves the text of another language (decision 0015; the editor's language autosave).
 * - Permission: `pages.update` (editors don't write pages through the generic collection routes).
 * - The entries service's language save: only translatable fields, the same conflict guard as `saveDraft`.
 * - After a new version: hook `onEntrySave`.
 */
export async function savePageLanguage(ctx: ServiceContext, id: string, input: z.input<typeof SavePageLanguageInput>): Promise<Entry> {
  assertCan(ctx.actor, 'pages.update')
  const parsed = parseInput(SavePageLanguageInput, input)
  const saved = await uncheckedEntries.save(ctx, PAGES, id, parsed)
  if (saved.meta.latestVersionId !== parsed.baseVersionId) await ctx.hooks.run(ctx, 'onEntrySave', { collection: PAGES, entry: saved })
  return saved
}

/**
 * Publishes a version (default: latest).
 * - Permission: `pages.publish`. NOT_FOUND for unknown page or a `versionId` of another page.
 * - The collection service re-validates the version (blocks, required fields), checks every reference and the
 *   alt-text rule, sets `published_version_id`/`status`/`published_at`, audits and requests the deploy.
 * - A new slug for a page that was live redirects its old path to the new one (301, decision 0012); a path that
 *   is a page again loses its redirect. So do translated slugs and item addresses that moved (`followPublicPaths`).
 * - After commit: hooks `onEntryPublish` and `onPublish`.
 */
export async function publishPage(ctx: ServiceContext, id: string, input: z.input<typeof PublishInput>): Promise<Page> {
  assertCan(ctx.actor, 'pages.publish')
  const { versionId, note } = parseInput(PublishInput, input)
  const previousSlug = await liveSlug(ctx, await uncheckedEntries.get(ctx, PAGES, id))
  // The note goes with the publish entry in the audit log (decision 18).
  const entry = await uncheckedEntries.publish(ctx, PAGES, id, { ...(versionId ? { versionId } : {}), ...(note ? { note } : {}) })
  const page = toPage(entry)
  const version = toVersion(await uncheckedEntries.getVersion(ctx, PAGES, entry.id, entry.meta.publishedVersionId!))
  await followRename(ctx, page, previousSlug)
  await followPublicPaths(ctx)
  await ctx.hooks.run(ctx, 'onEntryPublish', { collection: PAGES, entry })
  await ctx.hooks.run(ctx, 'onPublish', { page, version })
  return page
}

/**
 * Takes a page off the site. Versions are kept.
 * - Permission: `pages.publish`. NOT_FOUND. Idempotent: a page that is not published is returned unchanged
 *   (no deploy, no audit, no hooks).
 */
export async function unpublishPage(ctx: ServiceContext, id: string): Promise<Page> {
  assertCan(ctx.actor, 'pages.publish')
  const before = await uncheckedEntries.get(ctx, PAGES, id)
  const entry = await uncheckedEntries.unpublish(ctx, PAGES, before.id)
  const page = toPage(entry)
  if (before.meta.status === 'published') {
    await ctx.hooks.run(ctx, 'onEntryUnpublish', { collection: PAGES, entry })
    await ctx.hooks.run(ctx, 'onUnpublish', { page })
  }
  return page
}

/**
 * Deletes a page and (by cascade) all its versions.
 * - Permission: `pages.delete`. NOT_FOUND.
 * - CONFLICT when other pages, the navigation or the footer link to it (fields or block trees, in latest or published content),
 *   listing them — checked by the collection service, which also audits and deploys when it was published.
 * - After commit: hooks `onEntryDelete` and `onPageDelete`.
 */
export async function deletePage(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'pages.delete')
  const page = toPage(await uncheckedEntries.get(ctx, PAGES, id))
  await uncheckedEntries.remove(ctx, PAGES, page.id)
  await ctx.hooks.run(ctx, 'onEntryDelete', { collection: PAGES, id: page.id })
  await ctx.hooks.run(ctx, 'onPageDelete', { pageId: page.id, slug: page.slug, title: page.title })
}

/**
 * Version history, newest first, without content.
 * - Permission: `pages.read`. NOT_FOUND for unknown page. Paginated with `query`.
 * - `isPublished` marks the currently published version. Author names joined.
 */
export async function listPageVersions(
  ctx: ServiceContext,
  pageId: string,
  query: z.input<typeof ListQuery>
): Promise<Paginated<PageVersionSummary>> {
  assertCan(ctx.actor, 'pages.read')
  const result = await uncheckedEntries.listVersions(ctx, PAGES, pageId, query)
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
 * - Permission: `pages.read`. NOT_FOUND unless the version belongs to `pageId`.
 * - `locale`: block text in that language (falling back where it is not translated); default language without it.
 */
export async function getPageVersion(ctx: ServiceContext, pageId: string, versionId: string, options: { locale?: string } = {}): Promise<PageVersion> {
  assertCan(ctx.actor, 'pages.read')
  return toVersion(await uncheckedEntries.getVersionIn(ctx, PAGES, pageId, versionId, options.locale))
}

/**
 * Restores an old version by **copying** it into a new version (history is never rewritten).
 * - Permission: `pages.update`. NOT_FOUND unless the version belongs to `pageId`.
 * - Same CONFLICT guard as `saveDraft` with `input.baseVersionId`. Re-validated against today's blocks.
 * - Note `Restored from <date> (<author>)`; `latest_version_id` moves. Does not publish. Audited with `restoredFrom`.
 */
export async function restorePageVersion(
  ctx: ServiceContext,
  pageId: string,
  versionId: string,
  input: z.input<typeof RestoreVersionInput>
): Promise<PageVersion> {
  assertCan(ctx.actor, 'pages.update')
  const { baseVersionId } = parseInput(RestoreVersionInput, input)
  const entry = await uncheckedEntries.restore(ctx, PAGES, pageId, versionId, { baseVersionId })
  const version = toVersion(await uncheckedEntries.getVersion(ctx, PAGES, entry.id, entry.meta.latestVersionId!))
  await ctx.hooks.run(ctx, 'onEntrySave', { collection: PAGES, entry })
  await ctx.hooks.run(ctx, 'onPageSave', { page: toPage(entry), version })
  return version
}

/** Published pages joined with their published version (slug, title, SEO and content as they are live). */
function publishedQuery(ctx: ServiceContext) {
  return ctx.db
    .select({ page: tables.pages, version: tables.pagesVersions })
    .from(tables.pages)
    .innerJoin(tables.pagesVersions, eq(tables.pages.publishedVersionId, tables.pagesVersions.id))
}

/**
 * Slugs of all published pages, for the site's `getStaticPaths` and the sitemap — as they are live (the
 * published version's slug, not a pending rename).
 * - Permission: `pages.read` (the public read token's user has it). `noindex` filtering is the sitemap's job.
 */
export async function listPublishedSlugs(ctx: ServiceContext): Promise<PublishedSlug[]> {
  assertCan(ctx.actor, 'pages.read')
  const rows = await publishedQuery(ctx)
    .where(and(isNotNull(tables.pages.publishedVersionId), isNotNull(tables.pagesVersions.slug)))
    .orderBy(asc(tables.pagesVersions.slug))
  return rows.map(({ page, version }) => ({
    slug: version.slug ?? '',
    publishedAt: toIso(page.publishedAt ?? page.updatedAt),
    updatedAt: toIso(version.versionCreatedAt)
  }))
}

/**
 * The published version of a page by slug (`""` = home).
 * - Permission: `pages.read`.
 * - NOT_FOUND when no published page has the slug. Never falls back to a draft: slug, title, SEO and content
 *   all come from the published version.
 */
export async function getPublishedPage(ctx: ServiceContext, slug: string): Promise<PublishedPage> {
  assertCan(ctx.actor, 'pages.read')
  const [row] = await publishedQuery(ctx).where(eq(tables.pagesVersions.slug, slug)).limit(1)
  if (!row) throw notFound('Page not found')
  const { page, version } = row
  return {
    id: page.id,
    slug: version.slug ?? '',
    title: version.title ?? '',
    seo: toSeo({
      title: version.seoTitle,
      description: version.seoDescription,
      image: version.seoImageId ? { mediaId: version.seoImageId } : null,
      noindex: version.seoNoindex,
      canonical: version.seoCanonical
    }),
    content: version.content,
    publishedAt: toIso(page.publishedAt ?? version.versionCreatedAt)
  }
}

/** A page draft's content in another language, with the paths of text that still shows the default language's. */
export async function getPageDraftIn(ctx: ServiceContext, id: string, locale: string): Promise<{ content: BlockTree, missing: string[] }> {
  assertCan(ctx.actor, 'pages.read')
  const entry = await uncheckedEntries.get(ctx, PAGES, id, { locale })
  return { content: (entry.data.content as BlockTree | null) ?? [], missing: entry.meta.missing ?? [] }
}

/**
 * Translates the text of one block in a page draft (decision 0015; the AI's `translate_block`). Permission
 * `pages.update`. Only text props (strings, and repeater items' texts) are taken; the other languages and blocks
 * keep their translations. VALIDATION for the default language, an unknown language or block; CONFLICT when the
 * page changed since it was read (`baseVersionId`).
 */
export async function translatePageBlock(
  ctx: ServiceContext,
  id: string,
  input: { locale: string, blockId: string, props: Record<string, unknown>, baseVersionId?: string | null, note?: string }
): Promise<PageVersion> {
  assertCan(ctx.actor, 'pages.update')
  const languages = await readLanguages(ctx.db)
  if (input.locale === languages.default || !languages.others.some(other => other.code === input.locale)) {
    throw validation('Invalid input', [{ path: 'locale', message: 'One of the site\'s other languages' }])
  }
  const entry = await uncheckedEntries.get(ctx, PAGES, id, { locale: input.locale })
  const loaded = structuredClone(entry.data)
  const data = structuredClone(entry.data)
  let found = false
  const walk = (nodes: BlockTree) => {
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
  walk((data.content as BlockTree | null) ?? [])
  if (!found) throw validation('Invalid input', [{ path: 'blockId', message: 'No such block on this page' }])
  const fields = getCollection(PAGES)?.fields ?? []
  const saved = await uncheckedEntries.save(ctx, PAGES, id, {
    data: toTranslation(fields, data, loaded, new Set(entry.meta.missing ?? [])),
    baseVersionId: input.baseVersionId === undefined ? entry.meta.latestVersionId ?? null : input.baseVersionId,
    locale: input.locale,
    ...(input.note ? { note: input.note } : {})
  })
  return toVersion(await uncheckedEntries.getVersionIn(ctx, PAGES, id, saved.meta.latestVersionId!, input.locale))
}

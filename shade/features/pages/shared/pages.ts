import * as z from 'zod'
import { BlockTree } from '../../../blocks/types'
import { Id, ListQuery, Slug, Timestamp } from '../../../platform/common'
import { ImageValue } from '../../entries/shared/values'

/**
 * `draft`: never published, or unpublished. `published`: live on the site.
 * Whether a published page has newer unpublished edits is `hasUnpublishedChanges`, not a status.
 */
export const PageStatus = z.enum(['draft', 'published'])
export type PageStatus = z.infer<typeof PageStatus>

export const PageSeo = z.object({
  /** Overrides the page title in `<title>`; the site settings' title template still applies. */
  title: z.string().max(120).optional(),
  description: z.string().max(320).optional(),
  image: ImageValue.nullable().default(null),
  noindex: z.boolean().default(false),
  /** Absolute canonical URL when it differs from the page's own URL. */
  canonical: z.url().optional()
})
export type PageSeo = z.infer<typeof PageSeo>

/**
 * Changing some SEO fields: only the keys sent change, `null` clears one. No defaults, unlike `PageSeo`: a default
 * would make a missing key look sent (an update of the title alone cleared the image and `noindex`).
 */
export const PageSeoPatch = z.object({
  title: z.string().max(120).nullable().optional(),
  description: z.string().max(320).nullable().optional(),
  image: ImageValue.nullable().optional(),
  noindex: z.boolean().optional(),
  canonical: z.url().nullable().optional()
})
export type PageSeoPatch = z.infer<typeof PageSeoPatch>

/**
 * An item template (decision 0013): the page is built once per published item of `collection`, at
 * `/<path>/<item slug>`, with its blocks showing that item's fields. The page itself is not on the site.
 */
export const PageTemplate = z.object({
  /** A collection with item pages, e.g. `posts`. */
  collection: z.string().regex(/^[a-z][a-z0-9-]*$/).max(64),
  /** Where the items live: `nieuws` → `/nieuws/<slug>`. */
  path: Slug.min(1, 'Required')
})
export type PageTemplate = z.infer<typeof PageTemplate>

export const Page = z.object({
  id: Id,
  slug: Slug,
  title: z.string(),
  status: PageStatus,
  seo: PageSeo,
  template: PageTemplate.nullable(),
  publishedVersionId: Id.nullable(),
  latestVersionId: Id.nullable(),
  publishedAt: Timestamp.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp
})
export type Page = z.infer<typeof Page>

/** Row in the pages list. */
export const PageSummary = Page.extend({
  hasUnpublishedChanges: z.boolean()
})
export type PageSummary = z.infer<typeof PageSummary>

/** Immutable snapshot of a page's content. Every save creates one. */
export const PageVersion = z.object({
  id: Id,
  pageId: Id,
  content: BlockTree,
  /** The whole page as this version has it (title, slug, SEO, item template, content): the history compares it. */
  data: z.record(z.string(), z.unknown()),
  authorId: Id.nullable(),
  authorName: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: Timestamp
})
export type PageVersion = z.infer<typeof PageVersion>

/** Version without content, for history lists. */
export const PageVersionSummary = PageVersion.omit({ content: true, data: true }).extend({
  isPublished: z.boolean()
})
export type PageVersionSummary = z.infer<typeof PageVersionSummary>

/** What the editor loads: the page, its latest version, and whether that differs from the published one. */
export const PageWithDraft = Page.extend({
  draft: PageVersion.nullable(),
  hasUnpublishedChanges: z.boolean()
})
export type PageWithDraft = z.infer<typeof PageWithDraft>

export const PageListQuery = ListQuery.extend({
  status: PageStatus.optional(),
  /** Only pages whose latest version is not the published one. */
  hasUnpublishedChanges: z.stringbool().optional()
})
export type PageListQuery = z.infer<typeof PageListQuery>

export const CreatePageInput = z.object({
  title: z.string().trim().min(1).max(200),
  slug: Slug,
  seo: PageSeo.partial().optional(),
  /** Initial content, e.g. from a template. Validated with `validateBlockTree`. */
  content: BlockTree.default([])
})
export type CreatePageInput = z.infer<typeof CreatePageInput>

export const UpdatePageMetaInput = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  slug: Slug.optional(),
  seo: PageSeoPatch.optional(),
  /** Make the page an item template, or a normal page again (`null`). */
  template: PageTemplate.nullable().optional()
})
export type UpdatePageMetaInput = z.infer<typeof UpdatePageMetaInput>

export const SaveDraftInput = z.object({
  content: BlockTree,
  /**
   * The version the editor started from (`draft.id` when loaded). If the page's latest version
   * is no longer this one, someone else saved in between and the save is rejected with CONFLICT.
   * `null` only for a page without any version yet.
   */
  baseVersionId: Id.nullable(),
  note: z.string().trim().max(200).optional()
})
export type SaveDraftInput = z.infer<typeof SaveDraftInput>

/**
 * The text of another language (decision 0015), as the entries API's language save takes it: `data` holds the
 * translatable fields only (blocks as `{ [blockId]: props }`); everything else stays as it is.
 */
export const SavePageLanguageInput = z.object({
  data: z.record(z.string(), z.unknown()),
  baseVersionId: Id.nullable(),
  locale: z.string().min(1).max(10)
})
export type SavePageLanguageInput = z.infer<typeof SavePageLanguageInput>

export const PublishInput = z.object({
  /** Version to publish. Defaults to the latest version. */
  versionId: Id.optional(),
  note: z.string().trim().max(200).optional()
})
export type PublishInput = z.infer<typeof PublishInput>

export const RestoreVersionInput = z.object({
  /** Same conflict guard as `SaveDraftInput.baseVersionId`. */
  baseVersionId: Id.nullable()
})
export type RestoreVersionInput = z.infer<typeof RestoreVersionInput>

/** A published page as the public API serves it to the site. */
export const PublishedPage = z.object({
  id: Id,
  slug: Slug,
  title: z.string(),
  seo: PageSeo,
  content: BlockTree,
  publishedAt: Timestamp
})
export type PublishedPage = z.infer<typeof PublishedPage>

export const PublishedSlug = z.object({
  slug: Slug,
  publishedAt: Timestamp,
  updatedAt: Timestamp
})
export type PublishedSlug = z.infer<typeof PublishedSlug>

/** A page version written through MCP, for the "AI changes" review page. */
export const AiChange = z.object({
  versionId: Id,
  /** The collection of the changed entry: `pages`, `posts`, a plugin's (decision 23). */
  collection: z.string(),
  entryId: Id,
  /** The entry's title (its title field). */
  title: z.string(),
  authorId: Id.nullable(),
  authorName: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: Timestamp,
  /** Still the entry's latest version (nothing saved on top of it). */
  isLatest: z.boolean(),
  isPublished: z.boolean(),
  /** Version before this one, for the diff and revert; null for an entry the AI created. */
  previousVersionId: Id.nullable()
})
export type AiChange = z.infer<typeof AiChange>

export const AiChangeQuery = ListQuery.extend({
  /** Only this collection's changes. */
  collection: z.string().max(64).optional(),
  entryId: Id.optional(),
  /** Only versions nobody reviewed yet: still the latest, and not published. */
  pendingOnly: z.stringbool().optional()
})

/** Which change to revert: the version, and its collection (`pages` when left out). */
export const RevertAiChangeQuery = z.object({ collection: z.string().max(64).default('pages') })
export type AiChangeQuery = z.infer<typeof AiChangeQuery>

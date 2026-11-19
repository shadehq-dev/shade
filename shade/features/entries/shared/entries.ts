import * as z from 'zod'
import { BaseUpdatedAt, Id, ListQuery, Timestamp } from '../../../kernel/common.ts'
import type { PublishedMedia } from '../../media/shared/index.ts'

/*
 * API shapes of collection entries. An entry's own fields live in `data` (typed per collection with
 * `EntryData<typeof collection>` from @shadestack/collections); system state lives in `meta`, so a field
 * named "status" never collides with the entry's publishing status.
 */

export const EntryStatus = z.enum(['draft', 'published'])
export type EntryStatus = z.infer<typeof EntryStatus>

export const EntryMeta = z.object({
  /** `draft` until first published; `published` while a version is live. Collections without drafts: always `published`. */
  status: EntryStatus,
  latestVersionId: Id.nullable(),
  publishedVersionId: Id.nullable(),
  publishedAt: Timestamp.nullable(),
  /** The working copy differs from the published version. */
  hasUnpublishedChanges: z.boolean(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  createdBy: Id.nullable(),
  updatedBy: Id.nullable(),
  /** Set when the entry was read in a language other than the default (decision 0005). */
  locale: z.string().optional(),
  /** With `locale`: paths of text that is not translated yet and shows the default language. */
  missing: z.array(z.string()).optional(),
  /**
   * With `locale`: paths of translated text that is out of date, because the default language's text changed after it
   * was last saved or marked as done (decision 0005 point 7.1).
   */
  outdated: z.array(z.string()).optional(),
  /** In a list: the site's other languages with out-of-date text in this entry (decision 0005 point 7.1). */
  outdatedLanguages: z.array(z.string()).optional(),
  /**
   * Set when the reader's custom role limits their changes to this collection's entries to their own or their groups'
   * (decision 0006 point 17) and this entry is not one of them: they may view it, not edit, delete or publish it.
   */
  limited: z.literal(true).optional()
})
export type EntryMeta = z.infer<typeof EntryMeta>

/** One entry. Singletons have id `"1"`. */
export interface Entry<T = Record<string, unknown>> {
  id: string
  collection: string
  data: T
  meta: EntryMeta
}

/** The groups an admin gives an entry (decision 0006 point 17): every one it belongs to after the change. */
export const EntryGroupsInput = z.object({ groups: z.array(Id).max(100) })

/** Marks one out-of-date translated field as done (decision 0005 point 7.1): its path as the entry reads (`items.2.label`). */
export const TranslationDoneInput = z.object({ locale: z.string().min(1).max(10), path: z.string().min(1).max(500) })

export const EntryVersionSummary = z.object({
  id: Id,
  entryId: z.string(),
  note: z.string().nullable(),
  authorId: Id.nullable(),
  authorName: z.string().nullable(),
  createdAt: Timestamp,
  isPublished: z.boolean()
})
export type EntryVersionSummary = z.infer<typeof EntryVersionSummary>

export interface EntryVersion<T = Record<string, unknown>> extends EntryVersionSummary {
  data: T
}

/** Comparison operators for `where`. `contains` is case-insensitive substring on text columns. */
export const FILTER_OPERATORS = ['eq', 'ne', 'in', 'nin', 'gt', 'gte', 'lt', 'lte', 'contains', 'exists'] as const
export type FilterOperator = (typeof FILTER_OPERATORS)[number]

/**
 * `{ "<field path>": { "<operator>": value } }`, e.g. `{ "seniority": { "eq": "senior" }, "seo.noindex": { "eq": false } }`.
 * Field paths address columns (scalars, groups with dots, `<relation>` for the related id).
 * The service rejects unknown paths and operators that do not fit the column type (VALIDATION).
 */
export const EntryFilter = z.record(
  z.string().regex(/^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)*$/).max(100),
  z.partialRecord(z.enum(FILTER_OPERATORS), z.unknown())
)
export type EntryFilter = z.infer<typeof EntryFilter>

/** Query string of list endpoints. `where` is URL-encoded JSON. `sort`: field path, `-` prefix for descending. */
export const EntryListQuery = ListQuery.omit({ order: true }).extend({
  where: z.string().max(4000).transform((value, ctx) => {
    try {
      return EntryFilter.parse(JSON.parse(value))
    } catch {
      ctx.addIssue({ code: 'custom', message: '`where` must be JSON like {"field":{"eq":"value"}}', params: { key: 'entries.errors.whereJson' } })
      return z.NEVER
    }
  }).optional(),
  /** Drafts (working copies), only published entries, or both. Admin default: `any`. */
  status: z.enum(['draft', 'published', 'any']).default('any'),
  /** How deep relations are populated with the related entries (0 = ids only). */
  depth: z.coerce.number().int().min(0).max(2).default(0),
  /**
   * Only these entries, a comma list of at most 1000 ids (a plugin's entry column filter, E4 point 3); an id that is no
   * entry's matches nothing. With the other filters, search and sort as usual.
   */
  ids: z.string().max(40_000).transform(value => value.split(',').map(id => id.trim()).filter(Boolean)).pipe(z.array(z.string().max(200)).max(1000)).optional()
})
export type EntryListQuery = z.infer<typeof EntryListQuery>

export const CreateEntryInput = z.object({
  /** Validated against the collection's fields by the service (`buildEntrySchema`). */
  data: z.record(z.string(), z.unknown()),
  note: z.string().trim().max(200).optional()
})
export type CreateEntryInput = z.infer<typeof CreateEntryInput>

export const SaveEntryInput = z.object({
  data: z.record(z.string(), z.unknown()),
  /** The version the editor started from; CONFLICT when someone else saved in between. */
  baseVersionId: Id.nullable(),
  /**
   * Collections without drafts (no versions): the entry's `meta.updatedAt` the editor started from; CONFLICT when
   * someone else saved in between (concurrency pass CP1). Unused with drafts.
   */
  baseUpdatedAt: BaseUpdatedAt,
  note: z.string().trim().max(200).optional(),
  /**
   * Save the text of another language: `data` holds its translatable fields only (repeater items with their
   * `id`); everything else stays as it is (decision 0005).
   */
  locale: z.string().max(10).optional()
})
export type SaveEntryInput = z.infer<typeof SaveEntryInput>

export const PublishEntryInput = z.object({
  /** Version to publish; default the latest. */
  versionId: Id.optional(),
  /** Why it is published ("Prices for 2027"): kept with the publish entry in the audit log (decision 18). */
  note: z.string().trim().max(200).optional()
})
export type PublishEntryInput = z.infer<typeof PublishEntryInput>

/** A published entry as the read API returns it to the site build. */
export interface PublishedEntry<T = Record<string, unknown>> {
  id: string
  collection: string
  data: T
  /** Media referenced by `data`, keyed by id (like `PublishedPage.media`). */
  media: Record<string, PublishedMedia>
  /** Paths of entries (pages, item pages) linked from `data`, keyed by the entry's id; links that are not public are left out. */
  links: Record<string, string>
  publishedAt: string
  updatedAt: string
}

/**
 * A published entry without its content: what a list of addresses needs (`listPublishedSummaries`; read and publish
 * speed RP2). Experimental in the plugin SDK.
 */
export interface PublishedSummary {
  id: string
  /** The collection's `slugField` in the language read, the default language's where it has none; null without one. */
  slug: string | null
  /** The collection's title field, the same way; null when the public API hides it. */
  title: string | null
  publishedAt: string
  updatedAt: string
  /** The plain fields asked for, by their path (`seo.noindex`), in the language read. */
  fields: Record<string, unknown>
}

export const PublishedSummaryQuery = z.object({
  /** One of the site's visible languages (decision 0005); the default when none. */
  locale: z.string().max(10).optional(),
  /** Only these entries; ids that are no published entry give nothing. */
  ids: z.array(z.string().max(100)).optional(),
  /** Plain fields to add (`seo.noindex`), among the public API's fields: a hidden one is refused, never left out. */
  fields: z.array(z.string().max(200)).max(20).optional()
})
export type PublishedSummaryQuery = z.infer<typeof PublishedSummaryQuery>

export const PublishedEntryListQuery = ListQuery.omit({ order: true }).extend({
  where: EntryListQuery.shape.where,
  depth: EntryListQuery.shape.depth,
  /** One of the site's visible languages (decision 0005). Filters and search use the default language's text. */
  locale: z.string().max(10).optional()
})
export type PublishedEntryListQuery = z.infer<typeof PublishedEntryListQuery>

import * as z from 'zod'
import { BaseUpdatedAt, Id, ListQuery, Timestamp } from '../../../../kernel/common.ts'
import { PublishedMedia } from '../../../../modules/media/media/shared/index.ts'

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
  /** Set when the entry was read in a language other than the default (decision 0008). */
  locale: z.string().optional(),
  /** With `locale`: paths of text that is not translated yet and shows the default language. */
  missing: z.array(z.string()).optional(),
  /**
   * Set when the reader's custom role limits their changes to this collection's entries to their own or their groups'
   * (decision 0010 point 19) and this entry is not one of them: they may view it, not edit, delete or publish it.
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

/** The groups an admin gives an entry (decision 0010 point 19): every one it belongs to after the change. */
export const EntryGroupsInput = z.object({ groups: z.array(Id).max(100) })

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
   * Only these entries, a comma list of at most 1000 ids (a module's entry column filter, E4 point 3); an id that is no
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
   * `id`); everything else stays as it is (decision 0008).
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

/**
 * A published entry of the collection `slug` as the content API answers it, with `data` its published data
 * (`publishedDataSchema`): the shape of `PublishedEntry` for the OpenAPI document an instance gives a read token (KA17).
 */
export function publishedEntrySchema(slug: string, data: z.ZodType): z.ZodObject {
  return z.object({
    id: Id,
    collection: z.literal(slug),
    data,
    media: z.record(z.string(), PublishedMedia),
    links: z.record(z.string(), z.string()),
    publishedAt: Timestamp,
    updatedAt: Timestamp
  })
}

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
 * speed RP2). Experimental in the module SDK.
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
  /** One of the site's visible languages (decision 0008); the default when none. */
  locale: z.string().max(10).optional(),
  /** Only these entries; ids that are no published entry give nothing. */
  ids: z.array(z.string().max(100)).optional(),
  /** Plain fields to add (`seo.noindex`), among the public API's fields: a hidden one is refused, never left out. */
  fields: z.array(z.string().max(200)).max(20).optional(),
  /** The page of summaries (RS5i: the list is paged now); the first by default. */
  page: z.coerce.number().int().min(1).default(1),
  /** Summaries per page (default 100, at most 500). */
  perPage: z.coerce.number().int().min(1).max(500).default(100)
})
export type PublishedSummaryQuery = z.infer<typeof PublishedSummaryQuery>

/** One page of `listPublishedSummaries` (RS5i): the page's summaries and, when more follow, the next page's number as `next`. */
export interface PublishedSummaryPage {
  items: PublishedSummary[]
  /** The `page` to ask for the rest; absent on the last. */
  next?: number
}

export const PublishedEntryListQuery = ListQuery.omit({ order: true }).extend({
  where: EntryListQuery.shape.where,
  depth: EntryListQuery.shape.depth,
  /** One of the site's visible languages (decision 0008). Filters and search use the default language's text. */
  locale: z.string().max(10).optional()
})
export type PublishedEntryListQuery = z.infer<typeof PublishedEntryListQuery>

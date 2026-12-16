import * as z from 'zod'
import type { FieldDescriptor, FieldKind } from '../../../fields/index.ts'
import type { EntityVerb } from '../../../kernel/entities/index.ts'
import { EntryFilter } from './entries.ts'

/*
 * API shapes of a record entity's rows (RS5b): the generated service's list, get, create, patch and delete. A row's
 * own fields live in `data`; system state (id, created/updated, who made it, the trash mark) lives in `meta`, so a
 * field named "status" never collides with the row's own.
 */

/** One record's system state, as the generated service returns it. */
export const RecordMeta = z.object({
  createdAt: z.coerce.date(),
  /** Null when the entity's table carries no update time (RS5i's first hand-written entities). */
  updatedAt: z.coerce.date().nullable(),
  createdBy: z.string().nullable(),
  updatedBy: z.string().nullable(),
  /** Set when the entity deletes to the trash (`trash`): the row is kept until it is removed for good. */
  deletedAt: z.coerce.date().nullable()
})
export type RecordMeta = z.infer<typeof RecordMeta>

/** One record: its fields in `data`, its system state in `meta`. */
export interface RecordRow {
  id: string
  data: Record<string, unknown>
  meta: RecordMeta
}

/**
 * Query string of a record entity's list endpoint (RS5b): keyset paging — `limit` rows after the `after` cursor (the
 * base64 JSON of the last row's sort values of the page before), `where` as the entries' filter, `sort` a field path with
 * `-` for descending (default `-createdAt`, then `id`), `search` over the fields whose kind asks for it, and `trashed`
 * for an entity that deletes to the trash: `no` (default), `only` or `all`.
 */
export const RecordListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  after: z.string().max(4000).optional(),
  where: z.string().max(4000).transform((value, ctx) => {
    try {
      return EntryFilter.parse(JSON.parse(value))
    } catch {
      ctx.addIssue({ code: 'custom', message: '`where` must be JSON like {"field":{"eq":"value"}}', params: { key: 'entries.errors.whereJson' } })
      return z.NEVER
    }
  }).optional(),
  sort: z.string().max(50).optional(),
  search: z.string().trim().max(200).optional(),
  trashed: z.enum(['no', 'only', 'all']).default('no')
})
export type RecordListQuery = z.infer<typeof RecordListQuery>

/** The answer of a record entity's list endpoint: the page's rows and whether a next page follows (keyset paging). */
export interface RecordPage {
  items: RecordRow[]
  /** The cursor to pass as `after` for the next page; absent on the last. */
  next?: string
}

/** One column of an entity's generated admin list (RS5e): a leaf scalar field, groups flattened to dotted paths. */
export interface EntityListColumn {
  /** The field's dotted path (`seo.heading`). */
  path: string
  /** The field's label as declared; the admin shows it in its language (the module's locales). */
  label: string
  /** The field's kind, so the admin renders the cell with the kind's own list cell. */
  kind: FieldKind
}

/** One filter of an entity's generated admin list (RS5e): a filterable leaf field. */
export interface EntityListFilter extends EntityListColumn {
  /** The column's value type, which decides the operators and the filter's input. */
  type: 'text' | 'number' | 'boolean' | 'date' | 'datetime' | 'uuid'
  /** A select field's choices, as declared. */
  options?: readonly { label: string, value: string }[]
}

/**
 * A record entity's descriptor (RS5e), served at `GET /api/<module>/<entity>/descriptor`: what the generated admin
 * views (EntityList, EntityForm) build themselves from. Plain data (no functions), so it serialises; the labels
 * are as declared and the admin localises them.
 */
export interface EntityDescriptor {
  module: string
  name: string
  /** The entity's API path under `/api`: the declaration's `routes.path` or `<module>/<entity>`. */
  path: string
  labels: { singular: string, plural: string }
  /** The declaration's fields, in order: the form renders them (FieldForm, a FieldRenderer per field). */
  fields: readonly FieldDescriptor[]
  list: {
    /** The list's columns, in declaration order. */
    columns: readonly EntityListColumn[]
    /** Whether the list takes `search` (a top-level text field whose kind asks for it). */
    search: boolean
    filters: readonly EntityListFilter[]
    /** What the list may sort on: the filterable field paths, plus `createdAt`, `updatedAt` and `id`. */
    sorts: readonly string[]
  }
  /** Whether the entity deletes to the trash (`trashed` on the list). */
  trash: boolean
  /** The action each verb checks, as the declaration names it. */
  permissions: Record<EntityVerb, string>
}

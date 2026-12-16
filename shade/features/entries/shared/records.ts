import * as z from 'zod'
import { EntryFilter } from './entries.ts'

/*
 * API shapes of a record entity's rows (RS5b): the generated service's list, get, create, patch and delete. A row's
 * own fields live in `data`; system state (id, created/updated, who made it, the trash mark) lives in `meta`, so a
 * field named "status" never collides with the row's own.
 */

/** One record's system state, as the generated service returns it. */
export const RecordMeta = z.object({
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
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

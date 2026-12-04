import { validation } from './errors.ts'

/**
 * Helpers shared by the services: pagination, timestamps, id checks and Postgres error checks. Modules get
 * `likePattern`, `normalizeUuid`, `pageOf`, `toIso` and `toIsoOrNull` too (`module-sdk/server.ts`, in the SDK contract).
 */

/** Limit and offset for a parsed `ListQuery` (defaults already applied by Zod). */
export function pageOf(query: { page: number, perPage: number }): { limit: number, offset: number } {
  return { limit: query.perPage, offset: (query.page - 1) * query.perPage }
}

/** Timestamps travel as ISO strings (`Timestamp` in `kernel/common.ts`). */
export const toIso = (date: Date): string => date.toISOString()
export const toIsoOrNull = (date: Date | null): string | null => (date ? date.toISOString() : null)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Route parameters reach services unvalidated; checking them before they hit a uuid column turns a malformed
 * id into NOT_FOUND instead of a Postgres error (500). Returns the id lowercased (Postgres' canonical form),
 * so comparisons with actor and row ids are exact.
 */
export function normalizeUuid(id: string): string | null {
  return UUID.test(id) ? id.toLowerCase() : null
}

/** Escapes `%`, `_` and `\` so user input matches literally inside an ILIKE pattern. */
export function likePattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, '\\$&')}%`
}

/** A `like` pattern for values that start with `prefix`, its `%`, `_` and `\` matched as themselves. */
export function startsWithPattern(prefix: string): string {
  return `${prefix.replace(/[\\%_]/g, '\\$&')}%`
}

/** The most keys one page of a module's kv or files gives. */
export const KEY_PAGE_MAX = 1000

/**
 * A page of a module's keys, checked the same for kv and files (review foundation 11): `prefix` a text of at most
 * `maxKeyLength`, `limit` a whole number from 1 to 1000 (default 100; outside it VALIDATION, never quietly changed), and
 * `cursor` the text a list gave. Both list in byte order (`collate "C"`), so a cursor means the same in each.
 */
export function keyPage(options: { prefix?: unknown, limit?: unknown, cursor?: unknown }, maxKeyLength: number): { prefix: string, limit: number, cursor: string | null } {
  const prefix = options.prefix ?? ''
  if (typeof prefix !== 'string' || prefix.length > maxKeyLength) throw validation(`A prefix is a text of at most ${maxKeyLength} characters`)
  const limit = options.limit ?? 100
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > KEY_PAGE_MAX) throw validation(`A list gives 1 to ${KEY_PAGE_MAX} keys at a time`)
  if (options.cursor !== undefined && options.cursor !== null && typeof options.cursor !== 'string') throw validation({ key: 'common.errors.cursorText' }, 'A cursor is the text a list gave')
  return { prefix, limit, cursor: (options.cursor as string | null | undefined) || null }
}

/**
 * True when `error` (or its cause — Drizzle wraps driver errors) is a unique violation,
 * optionally on a given constraint.
 */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  for (let e: unknown = error; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    const pg = e as { code?: string, constraint_name?: string }
    if (pg.code === '23505') return !constraint || pg.constraint_name === constraint
  }
  return false
}

/**
 * True when `error` (or its cause) says a row others still refer to can't go: a foreign key violation, or a restrict
 * violation (`on delete restrict`).
 */
export function isForeignKeyViolation(error: unknown): boolean {
  for (let e: unknown = error; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    const code = (e as { code?: string }).code
    if (code === '23503' || code === '23001') return true
  }
  return false
}

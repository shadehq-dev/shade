/**
 * Helpers shared by the services: pagination, timestamps, id checks and Postgres error checks.
 * Not exported from the package.
 */

/** Limit and offset for a parsed `ListQuery` (defaults already applied by Zod). */
export function pageOf(query: { page: number, perPage: number }): { limit: number, offset: number } {
  return { limit: query.perPage, offset: (query.page - 1) * query.perPage }
}

/** Timestamps travel as ISO strings (`Timestamp` in `platform/common.ts`). */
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

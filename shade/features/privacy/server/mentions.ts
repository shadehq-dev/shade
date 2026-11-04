import { sql, type SQL } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'

/**
 * Rows whose JSON column names `email` anywhere in it (review foundation 10): a webhook delivery's message, a plugin's
 * backup. The address as JSON writes it (escaped), matched as itself (`%` and `_` too), case-insensitively. For a
 * value at a known place, compare that place instead (a form's answers, an audit entry's `meta`).
 */
export function mentionsAddress(column: AnyPgColumn, email: string): SQL {
  const asJson = JSON.stringify(email.toLowerCase()).slice(1, -1).replace(/[\\%_]/g, '\\$&')
  return sql`lower(${column}::text) like ${`%${asJson}%`}`
}

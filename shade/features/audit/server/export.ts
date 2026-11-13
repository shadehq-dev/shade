import { and, asc, min, sql, type SQL } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import type { AuditEntry, AuditExportFormat, AuditExportQuery } from '../shared/audit.ts'
import { auditLog } from './audit.sql.ts'
import { screenFilter, toAuditEntry } from './audit.ts'

/*
 * The file of an audit log export (decision 0019 points 12.2 to 12.4): the entries the screen's filters find, oldest first in
 * one stable order (`created_at`, `id`), read by keyset in pages so no export holds the log in memory. CSV (UTF-8 with
 * a byte order mark, RFC 4180, one header row, cells that a spreadsheet would run as a formula start with `'`) or
 * NDJSON (one entry a line, as stored). It takes a database and no actor: the team's export service checked first.
 */

/** Entries read per page. */
export const AUDIT_EXPORT_PAGE = 500

/** The fields of a file, in their order (decision 0019 point 12.3). */
export const AUDIT_EXPORT_FIELDS = ['id', 'createdAt', 'actorId', 'actorName', 'actorPlugin', 'via', 'action', 'targetType', 'targetId', 'summary', 'meta'] as const

/** The entry with its fields in the file's order. */
function ordered(entry: AuditEntry): Record<(typeof AUDIT_EXPORT_FIELDS)[number], unknown> {
  return Object.fromEntries(AUDIT_EXPORT_FIELDS.map(field => [field, entry[field]])) as Record<(typeof AUDIT_EXPORT_FIELDS)[number], unknown>
}

/** A CSV cell (point 4): a leading `=`, `+`, `-`, `@`, tab or carriage return gets a `'`; quoted per RFC 4180 when needed. */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

/** One line of the file, with its line end. */
export function exportLine(format: AuditExportFormat, entry: AuditEntry): string {
  const fields = ordered(entry)
  if (format === 'ndjson') return `${JSON.stringify(fields)}\n`
  return `${AUDIT_EXPORT_FIELDS.map((field) => {
    const value = fields[field]
    if (value === null || value === undefined) return ''
    return csvCell(typeof value === 'string' ? value : JSON.stringify(value))
  }).join(',')}\r\n`
}

/** What a file starts with: the byte order mark and the header row for CSV, nothing for NDJSON. */
export function exportHeader(format: AuditExportFormat): string {
  return format === 'csv' ? `\uFEFF${AUDIT_EXPORT_FIELDS.join(',')}\r\n` : ''
}

/**
 * The file, a page of entries a chunk. `counted` hears how many entries each page held. Read in one snapshot by the
 * caller (`db` a transaction in `repeatable read`) when the file must come out the same twice.
 */
export async function* writeAuditExport(db: DbOrTx, query: AuditExportQuery, format: AuditExportFormat, counted?: (entries: number) => void): AsyncIterable<Uint8Array> {
  const encoder = new TextEncoder()
  const header = exportHeader(format)
  if (header) yield encoder.encode(header)
  const where = screenFilter(query)
  let after: Cursor | null = null
  for (;;) {
    const rows = await pageAfter(db, where, after)
    if (!rows.length) return
    counted?.(rows.length)
    yield encoder.encode(rows.map(({ row }) => exportLine(format, toAuditEntry(row))).join(''))
    if (rows.length < AUDIT_EXPORT_PAGE) return
    const last = rows[rows.length - 1]!
    after = { at: last.at, id: last.row.id }
  }
}

/** Where a page ends: `created_at` as Postgres's text, to the microsecond (a JavaScript date loses the last three digits). */
interface Cursor {
  at: string
  id: string
}

/** The next page of matching entries after `cursor`, oldest first. */
async function pageAfter(db: DbOrTx, where: SQL | undefined, cursor: Cursor | null): Promise<{ row: typeof auditLog.$inferSelect, at: string }[]> {
  return db.select({ row: auditLog, at: sql<string>`${auditLog.createdAt}::text` }).from(auditLog)
    .where(cursor ? and(where, sql`(${auditLog.createdAt}, ${auditLog.id}) > (${cursor.at}::timestamptz, ${cursor.id}::uuid)`) : where)
    .orderBy(asc(auditLog.createdAt), asc(auditLog.id))
    .limit(AUDIT_EXPORT_PAGE)
}

/** The first day the log still holds (`2026-10-01`, UTC), or null when it is empty: an export offers no day before it. */
export async function earliestAuditDay(db: DbOrTx): Promise<string | null> {
  const [row] = await db.select({ first: min(auditLog.createdAt) }).from(auditLog)
  return row?.first ? row.first.toISOString().slice(0, 10) : null
}

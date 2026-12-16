import { createHash } from 'node:crypto'
import { openSnapshot, type Snapshot } from '../../../../kernel/db/snapshot.ts'
import { earliestAuditDay, writeAuditExport } from '../../../audit/audit/server/index.ts'
import { AuditExportOptions, type AuditExportFormat, type AuditExportQuery } from '../../../audit/audit/shared/index.ts'
import { composeEmail } from '../../../../modules/email/email/server/index.ts'
import type { DataProducer } from './take-data.ts'
import { withDb } from '../../../../kernel/context.ts'
import { db } from './data.ts'

/*
 * Exporting the audit log (decision 0018 point 12): the producer `audit` of the one way a copy of the instance's data
 * leaves it (`take-data.ts`: signing in again, the ticket, the limits, the audit entry and the email). An admin
 * (`audit.export`, the admin role only) takes one export: its format and its filters, bound to the ticket. The export
 * reads the log in one snapshot (a read-only transaction in `repeatable read`) twice: first to count the entries and hash
 * the file, then to stream it. So the audit entry and the email to every admin, written before the first byte, hold the
 * file's SHA-256 and its count, and the browser can check the file it got (the dialog asks for them as the copy's
 * result). Ten a day, one at a time.
 */

/** Exports of the audit log per instance in 24 hours (decision 0018 point 12.8). */
export const AUDIT_EXPORTS_PER_DAY = 10

const formatName = (format: AuditExportFormat) => format === 'csv' ? 'CSV' : 'NDJSON'

/**
 * The audit log export as a copy an admin takes: action `audit.export`, options `{ format, query }` (VALIDATION for
 * filters the export does not take: no days, more than 366 of them). The dialog gets the first day the log holds
 * (`earliest`), and the result the count and SHA-256 (`entries`, `sha256`), as audited and emailed. The snapshot is
 * given back when the body ends, fails or is dropped.
 */
export const auditDataProducer: DataProducer<{ format: AuditExportFormat, query: AuditExportQuery }> = {
  kind: 'audit',
  action: 'audit.export',
  source: 'audit',
  options: AuditExportOptions,
  perDay: AUDIT_EXPORTS_PER_DAY,
  details: async ctx => ({ earliest: await earliestAuditDay(ctx) }),
  prepare: async (ctx, { format, query }) => {
    let snapshot: Snapshot | null = null
    try {
      snapshot = await openSnapshot(db(ctx), 'an audit log export')
      const tx = snapshot.tx
      const file = await measure(counted => writeAuditExport(withDb(ctx, tx), query, format, counted))
      const opened = snapshot
      return {
        filename: `audit-log-${query.from}-to-${query.to}.${format}`,
        contentType: format === 'csv' ? 'text/csv; charset=utf-8' : 'application/x-ndjson; charset=utf-8',
        bytes: file.bytes,
        body: checked(writeAuditExport(withDb(ctx, opened.tx), query, format), file.sha256),
        audit: {
          targetType: 'audit_log',
          summary: `Exported ${file.entries} audit ${file.entries === 1 ? 'entry' : 'entries'} as ${formatName(format)} (${query.from} to ${query.to})`,
          meta: { format, query, entries: file.entries, sha256: file.sha256 }
        },
        result: { entries: file.entries, sha256: file.sha256 },
        email: (db, language, about) => composeEmail(withDb(ctx, db), 'alerts.audit-exported', language, {
          ...about,
          format: formatName(format),
          entries: String(file.entries),
          from: query.from,
          to: query.to,
          sha256: file.sha256
        }),
        close: () => opened.close()
      }
    } catch (error) {
      snapshot?.close()
      throw error
    }
  }
}

/** The file read once: its size, SHA-256 and entries, without keeping it. */
async function measure(write: (counted: (entries: number) => void) => AsyncIterable<Uint8Array>): Promise<{ bytes: number, sha256: string, entries: number }> {
  const hash = createHash('sha256')
  let bytes = 0
  let entries = 0
  const counted = (count: number) => {
    entries += count
  }
  for await (const chunk of write(counted)) {
    hash.update(chunk)
    bytes += chunk.length
  }
  return { bytes, sha256: hash.digest('hex'), entries }
}

/** The body's bytes, hashed on the way: an error at its end when they are not the file that was audited. */
async function* checked(body: AsyncIterable<Uint8Array>, sha256: string): AsyncIterable<Uint8Array> {
  const hash = createHash('sha256')
  for await (const chunk of body) {
    hash.update(chunk)
    yield chunk
  }
  if (hash.digest('hex') !== sha256) throw new Error('The audit log export changed while it streamed')
}

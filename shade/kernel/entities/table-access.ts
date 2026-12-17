import type { PgTable } from 'drizzle-orm/pg-core'
import { tableRowsByKeyset } from '../db/keyset.ts'
import type { EntityExportAccess } from './registry.ts'

/** How many rows one INSERT holds. */
const INSERT_PAGE = 500

/*
 * Server-only: this file imports `db/keyset.ts`, which pulls drizzle-orm in, so `kernel/entities/index.ts` — imported
 * by shared (browser) code — must not re-export it. Whoever needs it reaches for this file by path.
 */

/**
 * The access to an entity's main table for the export: rows a page at a time by keyset, inserts paged. Not scoped:
 * the declaring module wraps each with its own `own(...)` when it registers (`registerEntityExport`), so the export's
 * handle runs as the module.
 */
export function entityTableAccess(table: PgTable): EntityExportAccess {
  return {
    rows: db => tableRowsByKeyset(db, table),
    insert: async (db, rows) => {
      for (let at = 0; at < rows.length; at += INSERT_PAGE) await db.insert(table).values(rows.slice(at, at + INSERT_PAGE))
    }
  }
}

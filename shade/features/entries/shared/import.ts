import * as z from 'zod'
import type { MessageParams, ValidationIssue } from '../../../kernel/common.ts'

/*
 * Importing entries into one collection (decision 0005 point 15): a CSV or JSON file, checked row by row first (the dry
 * run), then saved as drafts by a queued job, as the team member who started it.
 */

/** The largest file an import takes: 5 MB. */
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024
/** The most rows a file may have. */
export const IMPORT_MAX_ROWS = 5000

/** The columns that are no field: the entry to update, and the language of the row. */
export const IMPORT_ID_COLUMN = 'id'
export const IMPORT_LOCALE_COLUMN = 'locale'

/** What the dialog sends with the file: the language of rows without a `locale` (none: the default language). */
export const ImportOptions = z.object({
  locale: z.string().max(10).optional(),
  /** Run: leave out the rows the dry run found errors in, instead of refusing the file. */
  skipErrors: z.boolean().default(false)
})
export type ImportOptions = z.input<typeof ImportOptions>

/** One problem of a row: the field (`''` for the row as a whole) and why. */
export interface ImportIssue {
  field: string
  message: string
  key?: string
  params?: MessageParams
}

/** What the dry run found for one row: a new draft, a new version of an entry, or errors. */
export type ImportRowCheck
  = | { row: number, action: 'create', title: string | null }
    | { row: number, action: 'update', entry: { id: string, title: string | null }, title: string | null }
    | { row: number, action: 'error', issues: ImportIssue[] }

/** The dry run's answer. Nothing was written. */
export interface ImportCheck {
  rows: ImportRowCheck[]
  /** Columns that name no field the file can fill, with why (`unknown`, or `nested`: only through JSON). */
  ignoredColumns: { column: string, reason: 'unknown' | 'nested' }[]
  totals: { create: number, update: number, error: number }
}

export type ImportStatus = 'running' | 'done' | 'failed'

/** A row an import left out (the dry run's errors, skipped) or could not save (failed), with why. */
export interface ImportProblem {
  row: number
  outcome: 'skipped' | 'failed'
  issues: ImportIssue[]
}

/** An import as its result screen shows it. */
export interface EntryImportView {
  id: string
  collection: string
  fileName: string
  status: ImportStatus
  /** Rows to save, and how many are done. */
  total: number
  done: number
  created: number
  updated: number
  /** Saved without a change: the entry already held these values. */
  unchanged: number
  skipped: number
  failed: number
  problems: ImportProblem[]
  /** Why the whole import stopped (a failed status). */
  error: string | null
  createdBy: { id: string, name: string } | null
  createdAt: string
  finishedAt: string | null
}

/** A row problem from a validation issue whose path is under `data.`. */
export const importIssueOf = (issue: ValidationIssue): ImportIssue => ({
  field: issue.path.replace(/^data\.?/, ''),
  message: issue.message,
  ...(issue.key ? { key: issue.key } : {}),
  ...(issue.params ? { params: issue.params } : {})
})

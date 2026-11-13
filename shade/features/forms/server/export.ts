import { and, asc, eq, gt, or } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { toIso } from '../../../kernel/service-helpers.ts'
import type { GivenConsent } from '../../consent/shared/index.ts'
import { entryBriefs } from '../../entries/server/index.ts'
import { formSubmissions } from './forms.sql.ts'

/*
 * Form submissions read a page at a time, for the CSV of one form (`exportFormSubmissions`) and for an instance's export
 * (decision 0003 point 11.2), so neither holds a form's submissions whole. No permission check: the callers check.
 */

/** The byte order mark that tells a spreadsheet the CSV is UTF-8. */
const BOM = String.fromCharCode(0xFEFF)

/** How many submissions are read at a time. */
const PAGE = 500

/** One submission in an instance's export: an allow-list (the keyed hash of the visitor's IP is left out). */
export interface ExportedSubmission {
  id: string
  createdAt: string
  /** `[{ label, value }]`, in the form's order when it was sent. */
  answers: { label: string, value: string }[]
  /** The page the form was on, if known. */
  pageId: string | null
  consent: GivenConsent | null
  read: boolean
}

type Row = typeof formSubmissions.$inferSelect

/** Every submission of a form, oldest first, a page at a time (keyset on the time sent and the id). */
async function* submissionRows(db: DbOrTx, formId: string): AsyncGenerator<Row> {
  let after: { createdAt: Date, id: string } | null = null
  for (;;) {
    const cursor: { createdAt: Date, id: string } | null = after
    const rows: Row[] = await db.select().from(formSubmissions)
      .where(and(eq(formSubmissions.formId, formId), cursor ? or(gt(formSubmissions.createdAt, cursor.createdAt), and(eq(formSubmissions.createdAt, cursor.createdAt), gt(formSubmissions.id, cursor.id))) : undefined))
      .orderBy(asc(formSubmissions.createdAt), asc(formSubmissions.id))
      .limit(PAGE)
    yield* rows
    if (rows.length < PAGE) return
    const last = rows.at(-1)!
    after = { createdAt: last.createdAt, id: last.id }
  }
}

/** The forms that have submissions, a deleted form's too (its title null), by id. */
export async function formsWithSubmissions(db: DbOrTx): Promise<{ id: string, title: string | null }[]> {
  const ids = (await db.selectDistinct({ formId: formSubmissions.formId }).from(formSubmissions).orderBy(formSubmissions.formId)).map(row => row.formId)
  const titles = new Map((await entryBriefs(db, 'forms', ids)).map(form => [form.id, form.title ?? null]))
  return ids.map(id => ({ id, title: titles.get(id) ?? null }))
}

/** A form's submissions in an instance's export, oldest first. */
export async function* exportedSubmissions(db: DbOrTx, formId: string): AsyncGenerator<ExportedSubmission> {
  for await (const row of submissionRows(db, formId)) {
    yield {
      id: row.id,
      createdAt: toIso(row.createdAt),
      answers: row.answers.map(answer => ({ label: answer.label, value: answer.value })),
      pageId: row.pageId ?? null,
      consent: row.consent ?? null,
      read: row.read
    }
  }
}

/** Values starting with = + - @ would be formulas in a spreadsheet: prefix them; quote what needs it. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/**
 * Every submission of a form as CSV (UTF-8 with BOM for spreadsheets), oldest first, line by line. Read twice: once
 * for the columns (every label that ever appeared, in order: fields are matched by label, so reordering keeps
 * columns), then for the rows.
 */
export async function* formSubmissionsCsv(db: DbOrTx, formId: string): AsyncGenerator<string> {
  const columns = new Set<string>()
  for await (const row of submissionRows(db, formId)) for (const answer of row.answers) columns.add(answer.label)
  yield `${BOM}${['Sent', ...columns].map(cell).join(',')}\r\n`
  for await (const row of submissionRows(db, formId)) {
    yield `${[toIso(row.createdAt), ...[...columns].map(label => row.answers.find(answer => answer.label === label)?.value ?? '')].map(cell).join(',')}\r\n`
  }
}

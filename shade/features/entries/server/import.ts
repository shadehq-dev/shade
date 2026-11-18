import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import { actorOf, teamMembersOf } from '../../team/server/index.ts'
import type { Action } from '../../../kernel/actions.ts'
import { afterCommit, inTransaction, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { forbidden, isShadeError, notFound, validation } from '../../../kernel/errors.ts'
import { assertCan, can as allowed } from '../../../kernel/permissions.ts'
import { QueueHandBack } from '../../../kernel/queue/consumer.ts'
import { normalizeUuid, toIso, toIsoOrNull } from '../../../kernel/service-helpers.ts'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import { isTranslatable, type FieldDescriptor } from '../../../fields/index.ts'
import { serverFieldType } from '../../../fields/server/index.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { csvCell } from '../../../kernel/csv.ts'
import { assertRoom, assertTeamRoom, hasRoom } from '../../limits/server/index.ts'
import { mediaIdsByFilename } from '../../media/server/index.ts'
import { announceJobs, defineQueue, enqueue } from '../../queue/server/index.ts'
import { readLanguages } from '../../settings/server/index.ts'
import { columnName } from '../shared/index.ts'
import {
  IMPORT_ID_COLUMN,
  IMPORT_LOCALE_COLUMN,
  ImportOptions,
  importIssueOf,
  type EntryImportView,
  type ImportCheck,
  type ImportIssue,
  type ImportProblem,
  type ImportRowCheck
} from '../shared/import.ts'
import { checkEntryWrite, createEntry, saveEntry } from './collections.ts'
import { idColumn, notTrashed, readEntry, trashedIds } from './entry-rows.ts'
import { fieldGuardOf, shown, withoutHidden, type FieldGuard } from './field-rules.ts'
import { readImportFile, type ImportFile, type ImportFileRow } from './import-file.ts'
import { entryImports } from './imports.sql.ts'
import type { Data, Row } from './mapping.ts'
import { column, resolveModel, type Model } from './model.ts'
import { titleOf } from './title.ts'
import { loadTranslations } from './translations.ts'

/*
 * Importing entries into one collection (decision 0005 point 15). A file's rows become new drafts, or new draft
 * versions of the entries they name (by `id`, else by the collection's slug field); nothing is published or deleted.
 *
 * - The dry run (`checkEntryImport`) reads the file, maps its columns to the collection's top-level fields by name,
 *   looks up relations and media given by slug or file name, finds the entry each row updates, and checks every row
 *   as the save would (`checkEntryWrite`: the permission, the data, the field rules of the member's role, save checks,
 *   references, unique values), plus what only a whole file can break: a unique value twice in it, and the entries
 *   limit for its new entries. Nothing is written.
 * - The run (`startEntryImport`) checks again, keeps the rows to save on an `entry_imports` row and queues the first
 *   batch. Each batch (`runImportBatch`, the queue `entries.import`) saves its rows one by one through `createEntry` and
 *   `saveEntry`, as the team member who started it with their role as it is now: permissions, field rules, versions and
 *   the audit log are a save's. A row that fails is recorded with why and the import goes on.
 * - A batch takes the import by a claim (`claimed_at`), not a lock: each row's save commits on its own and its
 *   progress right after, so a worker that stops loses at most the row between the two (saved again on the next try:
 *   an update saves nothing new; a create could be made twice).
 */

/** Rows a batch saves. */
export const IMPORT_BATCH = 100
/** A claim older than this was a batch that stopped: the next try takes the import again. Above the job's time limit. */
export const IMPORT_CLAIM_MS = 2 * 60_000
/** How long a try that finds the import claimed waits before it looks again. */
const HAND_BACK_MS = 15_000

/** The `entries.import` job: the import and the batch it is for. */
interface ImportJob {
  id: string
  batches: number
}

// ─── mapping ──────────────────────────────────────────────────────────────────────────────────────

/** How a file's columns map to the collection: fields by column, and the columns it can't fill. */
interface Columns {
  fields: [string, FieldDescriptor][]
  ignored: ImportCheck['ignoredColumns']
}

function columnsOf(model: Model, file: Pick<ImportFile, 'format' | 'columns'>): Columns {
  const fields: Columns['fields'] = []
  const ignored: Columns['ignored'] = []
  for (const name of file.columns) {
    if (name === IMPORT_ID_COLUMN || name === IMPORT_LOCALE_COLUMN) continue
    const field = model.fields.find(candidate => candidate.name === name)
    if (!field) ignored.push({ column: name, reason: 'unknown' })
    // CSV takes the fields one cell can hold; groups, lists, rich text and links come through JSON.
    else if (file.format === 'csv' && !serverFieldType(field).fromText?.(field)) ignored.push({ column: name, reason: 'nested' })
    else fields.push([name, field])
  }
  return { fields, ignored }
}

/** A row on its way to a save: its language (none: the default), the entry it names, its values, and what is wrong. */
export interface Planned {
  row: number
  values: Record<string, unknown>
  locale: string | undefined
  /** The entry it updates, once found; null: a new entry. */
  target: { id: string, title: string | null } | null
  data: Data
  issues: ImportIssue[]
}

/** Entries found by slug, grouped by slug. */
function bySlugOf<T extends { slug: string }>(entries: T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>()
  for (const entry of entries) grouped.set(entry.slug, [...grouped.get(entry.slug) ?? [], entry])
  return grouped
}

const issue = (field: string, keyed: { key: string }, message: string, params?: Record<string, string | number>): ImportIssue =>
  ({ field, message, key: keyed.key, ...(params ? { params } : {}) })

/** What the file names as the row's entry (`id`) and language (`locale`), and its values by field. */
function planRow(model: Model, columns: Columns, format: ImportFile['format'], fileRow: ImportFileRow, languages: { default: string, codes: Set<string> }, chosen: string | undefined): Planned & { id: string | null } {
  const { values } = fileRow
  const issues: ImportIssue[] = []
  const cellText = (value: unknown) => (typeof value === 'string' ? value.trim() : value === null || value === undefined ? '' : null)
  const idText = cellText(values[IMPORT_ID_COLUMN])
  if (idText === null) issues.push(issue(IMPORT_ID_COLUMN, { key: 'entries.import.errors.idText' }, 'An id is text'))
  const localeText = cellText(values[IMPORT_LOCALE_COLUMN])
  const locale = localeText || chosen || languages.default
  if (!languages.codes.has(locale)) issues.push(issue(IMPORT_LOCALE_COLUMN, { key: 'entries.import.errors.unknownLanguage' }, `"${String(locale)}" is not one of the site's languages`, { language: String(locale) }))
  const data: Data = {}
  for (const [name, field] of columns.fields) {
    if (!(name in values)) continue
    const value = values[name]
    data[field.name] = format === 'csv'
      ? (value === '' ? null : serverFieldType(field).fromText!(field)!(String(value)))
      : value
  }
  return { row: fileRow.row, values, locale: locale === languages.default ? undefined : locale, id: idText || null, target: null, data, issues }
}

/**
 * Relations and media given by slug or file name (top-level fields), looked up: a relation by its collection's slug
 * field, a file by its name in the library. One that is not found, or found more than once, is the row's issue.
 */
export async function resolveReferences(db: DbOrTx, model: Model, rows: Planned[]): Promise<void> {
  for (const field of model.fields) {
    if (field.kind === 'relation') {
      const target = resolveModel(field.to)
      const slugField = target.config.slugField
      const named = (value: unknown): value is string => typeof value === 'string' && value !== '' && !normalizeUuid(value)
      const wanted = rows.flatMap(row => [row.data[field.name]].flat().filter(named))
      if (!slugField || !wanted.length) continue
      const slugColumn = column(target.main.table, columnName(slugField))
      const found = await db.select({ id: idColumn(target), slug: slugColumn }).from(target.main.table)
        .where(and(inArray(slugColumn, [...new Set(wanted)]), notTrashed(target))) as { id: string, slug: string }[]
      const bySlug = bySlugOf(found)
      const item = target.config.labels.singular.toLowerCase()
      for (const row of rows) {
        const lookUp = (value: unknown) => {
          if (!named(value)) return value
          const ids = bySlug.get(value) ?? []
          if (ids.length > 1) row.issues.push(issue(field.name, { key: 'entries.import.errors.entryAmbiguous' }, `Several ${item} entries have the slug "${value}": give its id`, { item, value }))
          if (!ids.length) row.issues.push(issue(field.name, { key: 'entries.import.errors.entryNotFound' }, `No ${item} has the slug "${value}"`, { item, value }))
          return ids[0]?.id ?? value
        }
        const value = row.data[field.name]
        if (value === undefined || value === null) continue
        row.data[field.name] = Array.isArray(value) ? value.map(lookUp) : lookUp(value)
      }
    } else if (field.kind === 'image' || field.kind === 'file') {
      // A JSON value may be the id or the file name itself.
      const nameOf = (value: unknown) => {
        const id = typeof value === 'string' ? value : value && typeof value === 'object' ? (value as { mediaId?: unknown }).mediaId : undefined
        return typeof id === 'string' && id !== '' && !normalizeUuid(id) ? id : null
      }
      for (const row of rows) if (typeof row.data[field.name] === 'string') row.data[field.name] = { mediaId: row.data[field.name] }
      const wanted = rows.map(row => nameOf(row.data[field.name])).filter((name): name is string => name !== null)
      if (!wanted.length) continue
      const byName = await mediaIdsByFilename(db, wanted)
      for (const row of rows) {
        const name = nameOf(row.data[field.name])
        if (name === null) continue
        const ids = byName.get(name) ?? []
        if (ids.length > 1) row.issues.push(issue(field.name, { key: 'entries.import.errors.fileAmbiguous' }, `Several files are named "${name}": give its id`, { value: name }))
        else if (!ids.length) row.issues.push(issue(field.name, { key: 'entries.import.errors.fileNotFound' }, `No file named "${name}" in the media library`, { value: name }))
        else row.data[field.name] = { ...(row.data[field.name] as object), mediaId: ids[0] }
      }
    }
  }
}

/**
 * The entry each row updates: the one its `id` names (an id that is no entry, or one in the trash, is the row's issue),
 * else the one whose slug (in the row's language, else the default language's) is the row's slug, which then stays
 * as it is. A row in another language must find one: it is that entry's text.
 */
async function matchRows(db: DbOrTx, model: Model, rows: (Planned & { id: string | null })[]): Promise<void> {
  const item = model.config.labels.singular.toLowerCase()
  const byId = rows.filter(row => row.id !== null)
  const ids = [...new Set(byId.map(row => normalizeUuid(row.id!)).filter((id): id is string => id !== null))]
  const found = ids.length ? await db.select().from(model.main.table).where(inArray(idColumn(model), ids)) as Row[] : []
  const trashed = await trashedIds(db, model.slug, found.map(row => String(row.id)))
  const entries = new Map(found.map(row => [String(row.id), row]))
  const titles = async (keys: string[]) => {
    const read = await Promise.all(keys.map(key => readEntry(db, model, key)))
    return new Map(read.filter(entry => entry !== null).map(entry => [entry.id, titleOf(model, entry.data) || null]))
  }
  const titled = await titles(ids.filter(id => entries.has(id) && !trashed.has(id)))
  for (const row of byId) {
    const id = normalizeUuid(row.id!)
    if (!id || !entries.has(id)) row.issues.push({ field: IMPORT_ID_COLUMN, message: `No ${item} with this id`, key: 'entries.import.errors.idNotFound', params: { item } })
    else if (trashed.has(id)) row.issues.push(issue(IMPORT_ID_COLUMN, { key: 'entries.import.errors.inTrash' }, `This ${item} is in the trash: restore it first`, { item }))
    else row.target = { id, title: titled.get(id) ?? null }
  }

  const slugField = model.config.slugField
  const bySlug = slugField ? rows.filter(row => row.id === null && typeof row.data[slugField] === 'string' && row.data[slugField] !== '') : []
  if (slugField && bySlug.length) {
    const slugColumn = column(model.main.table, columnName(slugField))
    const slugs = [...new Set(bySlug.map(row => row.data[slugField] as string))]
    const inDefault = bySlugOf(await db.select({ id: idColumn(model), slug: slugColumn }).from(model.main.table)
      .where(and(inArray(slugColumn, slugs), notTrashed(model))) as { id: string, slug: string }[])
    const locales = model.main.locales['']
    const translated = locales && bySlug.some(row => row.locale)
      ? await db.select({ id: column(locales, 'parent_id'), locale: column(locales, 'locale'), slug: column(locales, columnName(slugField)) }).from(locales)
        .where(inArray(column(locales, columnName(slugField)), slugs)) as { id: string, locale: string, slug: string }[]
      : []
    const inTrash = await trashedIds(db, model.slug, translated.map(entry => String(entry.id)))
    const matched = new Map<number, string>()
    for (const row of bySlug) {
      const slug = row.data[slugField] as string
      const inLanguage = row.locale ? [...new Set(translated.filter(entry => entry.locale === row.locale && entry.slug === slug && !inTrash.has(String(entry.id))).map(entry => String(entry.id)))] : []
      const candidates = inLanguage.length ? inLanguage : (inDefault.get(slug) ?? []).map(entry => String(entry.id))
      if (candidates.length > 1) {
        row.issues.push(issue(slugField, { key: 'entries.import.errors.slugAmbiguous' }, `Several ${item} entries have the slug "${slug}": give the id`, { item, value: slug }))
        continue
      }
      if (!candidates.length) continue
      matched.set(row.row, candidates[0]!)
      // The slug found the entry: it stays as it is.
      row.data = Object.fromEntries(Object.entries(row.data).filter(([name]) => name !== slugField))
    }
    const named = await titles([...new Set(matched.values())])
    for (const row of bySlug) {
      const id = matched.get(row.row)
      if (id) row.target = { id, title: named.get(id) ?? null }
    }
  }
  for (const row of rows) {
    if (row.locale && !row.target && !row.issues.length) row.issues.push(issue('', { key: 'entries.import.errors.languageNeedsEntry' }, 'A row in another language is the text of an entry: give its id or slug'))
  }
}

/**
 * What a row's save sends: a new entry's data as the row has it; an update's, the entry's stored data (as the member
 * sees it) with the row's values over it, or in another language that language's stored text with the row's over it
 * (only fields with text per language). With the entry's latest version, for the save's check that nobody saved since.
 */
async function writeInput(db: DbOrTx, model: Model, guard: FieldGuard, row: Planned): Promise<{ data: Data, baseVersionId: string | null } | null> {
  if (!row.target) return { data: row.data, baseVersionId: null }
  const entry = await readEntry(db, model, row.target.id)
  if (!entry) return null
  if (!row.locale) return { data: { ...shown(guard, entry).data, ...row.data }, baseVersionId: entry.meta.latestVersionId }
  for (const name of Object.keys(row.data)) {
    const field = model.fields.find(candidate => candidate.name === name)!
    if (!isTranslatable(field)) row.issues.push(issue(name, { key: 'entries.import.errors.notTranslatable' }, 'This field has no text per language: import it in the default language', { field: field.label }))
  }
  const rows = await db.select().from(model.main.table).where(eq(idColumn(model), row.target.id)) as Row[]
  const [translations] = await loadTranslations(db, model.main, model.fields, rows)
  return { data: { ...withoutHidden(guard, translations?.[row.locale] ?? {}), ...row.data }, baseVersionId: entry.meta.latestVersionId }
}

/** A refused check or save as a row's issues. */
function issuesOf(error: unknown): ImportIssue[] {
  if (!isShadeError(error)) throw error
  if (error.issues?.length) return error.issues.map(importIssueOf)
  return [{ field: '', message: error.message, ...(error.key ? { key: error.key } : {}), ...(error.params ? { params: error.params } : {}) }]
}

// ─── the dry run ──────────────────────────────────────────────────────────────────────────────────

/** The collection an import may go into, and what the member may do there: read it, and create or update its entries. */
function importModel(ctx: ServiceContext, slug: string): { model: Model, mayCreate: boolean, mayUpdate: boolean } {
  const model = resolveModel(slug)
  assertCan(ctx.actor, `collections.${slug}.read` as Action)
  const mayCreate = allowed(ctx.actor, `collections.${slug}.create` as Action)
  const mayUpdate = allowed(ctx.actor, `collections.${slug}.update` as Action)
  if (!mayCreate && !mayUpdate) throw forbidden({ key: 'entries.import.errors.forbidden', params: { items: model.config.labels.plural.toLowerCase() } }, `Your role may not create or change ${model.config.labels.plural.toLowerCase()}`)
  if (model.singleton) throw validation({ key: 'entries.import.errors.singleton', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} is a single entry: there is nothing to import into`)
  // Saved entries of a collection without drafts are live at once: an import publishes nothing.
  if (!model.drafts) throw validation({ key: 'entries.import.errors.noDrafts', params: { items: model.config.labels.plural } }, `${model.config.labels.plural} have no drafts: every save is live at once, so they can't be imported`)
  return { model, mayCreate, mayUpdate }
}

async function languagesOf(db: DbOrTx): Promise<{ default: string, codes: Set<string> }> {
  const languages = await readLanguages(db)
  return { default: languages.default, codes: new Set([languages.default, ...languages.others.map(other => other.code)]) }
}

/** The rows of a file planned, their references looked up and their entries found: what both the dry run and a batch do. */
async function prepareRows(ctx: ServiceContext, model: Model, columns: Columns, format: ImportFile['format'], rows: ImportFileRow[], chosen: string | undefined): Promise<Planned[]> {
  const languages = await languagesOf(ctx.db)
  const planned = rows.map(row => planRow(model, columns, format, row, languages, chosen))
  await resolveReferences(ctx.db, model, planned)
  await matchRows(ctx.db, model, planned)
  return planned
}

/** Every row of `file` checked as its save would be, plus a unique value twice in the file and the entries limit. */
async function checkRows(ctx: ServiceContext, slug: string, file: ImportFile, chosen: string | undefined): Promise<{ check: ImportCheck, columns: Columns }> {
  const { model, mayCreate, mayUpdate } = importModel(ctx, slug)
  if (chosen !== undefined && !(await languagesOf(ctx.db)).codes.has(chosen)) {
    throw validation({ key: 'entries.import.errors.unknownLanguage', params: { language: chosen } }, `"${chosen}" is not one of the site's languages`)
  }
  const columns = columnsOf(model, file)
  const guard = fieldGuardOf(ctx, model)
  const planned = await prepareRows(ctx, model, columns, file.format, file.rows, chosen)
  const item = model.config.labels.plural.toLowerCase()
  const seen = new Map<string, { row: number, entry: string | null }>()
  const results: ImportRowCheck[] = []
  const creates: Planned[] = []
  for (const row of planned) {
    if (!row.issues.length) {
      if (row.target ? !mayUpdate : !mayCreate) {
        row.issues.push(row.target
          ? issue('', { key: 'entries.import.errors.mayNotUpdate' }, `Your role may not change ${item}`, { items: item })
          : issue('', { key: 'entries.import.errors.mayNotCreate' }, `Your role may not create ${item}`, { items: item }))
      }
    }
    let title: string | null = null
    if (!row.issues.length) {
      const input = await writeInput(ctx.db, model, guard, row)
      if (!row.issues.length && input) {
        try {
          const data = await checkEntryWrite(ctx, slug, row.target?.id ?? null, { data: input.data, ...(row.locale ? { locale: row.locale } : {}) })
          title = row.locale ? row.target?.title ?? null : titleOf(model, data) || null
          // A unique value twice in the file: the second would be refused once the first is saved.
          for (const field of model.fields) {
            const value = data[field.name]
            if (!field.unique || row.locale || value === null || value === undefined || value === '') continue
            const key = `${field.name}\u0000${String(value)}`
            const first = seen.get(key)
            // Rows that update the same entry may each keep its value.
            if (first && first.entry !== null && first.entry === row.target?.id) continue
            if (first) row.issues.push(issue(field.name, { key: 'entries.import.errors.uniqueInFile' }, `Row ${first.row} of the file already has this ${field.label.toLowerCase()}`, { row: first.row, field: field.label.toLowerCase() }))
            else seen.set(key, { row: row.row, entry: row.target?.id ?? null })
          }
        } catch (error) {
          row.issues.push(...issuesOf(error))
        }
      }
    }
    if (!row.issues.length && !row.target) creates.push(row)
    results.push(row.issues.length
      ? { row: row.row, action: 'error', issues: row.issues }
      : row.target
        ? { row: row.row, action: 'update', entry: row.target, title }
        : { row: row.row, action: 'create', title })
  }
  await limitCreates(ctx, creates, results)
  const totals = { create: 0, update: 0, error: 0 }
  for (const result of results) totals[result.action]++
  return { check: { rows: results, ignoredColumns: columns.ignored, totals }, columns }
}

/**
 * The entries limit (decision 0002 point 17) for the file's new entries: those past the room left, and all of them
 * when the database is full for the team, are errors. Counted as the save counts them, one at a time.
 */
async function limitCreates(ctx: ServiceContext, creates: Planned[], results: ImportRowCheck[]): Promise<void> {
  if (!creates.length) return
  let room = creates.length
  let refusal: ImportIssue | null = null
  try {
    await assertTeamRoom(ctx.db, ctx.actor)
  } catch (error) {
    room = 0
    refusal = issuesOf(error)[0]!
  }
  if (room && !(await hasRoom(ctx.db, 'entries', room))) {
    // The most that fit: the room is a count, so halve the range until it is found.
    let low = 0
    let high = room
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (await hasRoom(ctx.db, 'entries', middle)) low = middle
      else high = middle - 1
    }
    room = low
    refusal = await assertRoom(ctx.db, 'entries', room + 1).then(() => null, (error: unknown) => issuesOf(error)[0]!)
  }
  if (!refusal) return
  for (const row of creates.slice(room)) {
    const index = results.findIndex(result => result.row === row.row)
    results[index] = { row: row.row, action: 'error', issues: [refusal] }
  }
}

/** An uploaded file and what the dialog chose. */
export interface ImportUpload {
  name: string
  data: Uint8Array
}

/**
 * The dry run of importing `upload` into collection `slug` (decision 0005 point 15): per row a new draft, a new version
 * of which entry, or what is wrong. Writes nothing. Permission: read, and create or update (per row: a new entry needs
 * create, an update update). VALIDATION for a file it can't read, a singleton or a collection without drafts.
 */
export async function checkEntryImport(ctx: ServiceContext, slug: string, upload: ImportUpload, options: ImportOptions = {}): Promise<ImportCheck> {
  importModel(ctx, slug)
  const { locale } = ImportOptions.parse(options)
  return (await checkRows(ctx, slug, readImportFile(upload.name, upload.data), locale)).check
}

// ─── the run ──────────────────────────────────────────────────────────────────────────────────────

type ImportRecord = typeof entryImports.$inferSelect

/**
 * Starts importing `upload`: checks it again as the dry run does, then keeps the rows to save and queues the first
 * batch. Refused (VALIDATION) while rows have errors, unless `skipErrors`, which leaves them out (skipped, with why).
 * Audited as `collections.<slug>.import`; each row's save is audited as a save.
 */
export async function startEntryImport(ctx: ServiceContext, slug: string, upload: ImportUpload, options: ImportOptions = {}): Promise<EntryImportView> {
  const { model } = importModel(ctx, slug)
  const { locale, skipErrors } = ImportOptions.parse(options)
  const file = readImportFile(upload.name, upload.data)
  const { check } = await checkRows(ctx, slug, file, locale)
  const errors = check.rows.filter(row => row.action === 'error')
  if (errors.length && !skipErrors) throw validation({ key: 'entries.import.errors.rowsWithErrors', params: { count: errors.length } }, `Rows with errors: ${errors.length}. Correct them, or skip them.`)
  const failing = new Map(errors.map(row => [row.row, row]))
  const rows = file.rows.filter(row => !failing.has(row.row))
  if (!rows.length) throw validation({ key: 'entries.import.errors.nothingToImport' }, 'No row can be imported')
  const problems = file.rows.filter(row => failing.has(row.row)).map(row => ({ row: row.row, outcome: 'skipped' as const, issues: (failing.get(row.row) as Extract<ImportRowCheck, { action: 'error' }>).issues, values: row.values }))
  const record = await inTransaction(ctx, async (tx) => {
    const [created] = await tx.db.insert(entryImports).values({
      collection: slug,
      fileName: upload.name.slice(0, 200),
      format: file.format,
      locale: locale ?? null,
      columns: file.columns,
      rows,
      total: rows.length,
      skipped: problems.length,
      problems,
      createdBy: teamMemberIdOf(ctx)
    }).returning()
    await enqueue(tx.db, importQueue, { id: created!.id, batches: 0 }, { key: `import:${created!.id}` })
    await recordAudit(tx.db, ctx, {
      action: `collections.${slug}.import`,
      targetType: slug,
      targetId: created!.id,
      summary: `Started importing ${rows.length} ${model.config.labels.plural.toLowerCase()} from "${upload.name.slice(0, 200)}"${problems.length ? ` (${problems.length} row(s) with errors skipped)` : ''}`,
      meta: { rows: rows.length, skipped: problems.length, format: file.format }
    })
    await afterCommit(tx, () => announceJobs(ctx))
    return created!
  })
  return viewOf(record, ctx.actor ? { id: ctx.actor.id, name: ctx.actor.name } : null)
}

/** The outcome of saving one row: a new entry, a new version, nothing new, or why it failed. */
type RowOutcome = 'created' | 'updated' | 'unchanged' | { failed: ImportIssue[] }

async function saveRow(as: ServiceContext, model: Model, guard: FieldGuard, row: Planned): Promise<RowOutcome> {
  if (row.issues.length) return { failed: row.issues }
  const input = await writeInput(as.db, model, guard, row)
  if (!input) return { failed: [{ field: IMPORT_ID_COLUMN, message: 'This entry no longer exists', key: 'entries.import.errors.entryGone' }] }
  if (row.issues.length) return { failed: row.issues }
  try {
    if (!row.target) {
      await createEntry(as, model.slug, { data: input.data, note: 'Imported' })
      return 'created'
    }
    const saved = await saveEntry(as, model.slug, row.target.id, { data: input.data, baseVersionId: input.baseVersionId, note: 'Imported', ...(row.locale ? { locale: row.locale } : {}) })
    return saved.meta.latestVersionId === input.baseVersionId ? 'unchanged' : 'updated'
  } catch (error) {
    return { failed: issuesOf(error) }
  }
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500)

/** Ends an import: done, or failed with why. Its rows to save are let go. */
async function finish(db: DbOrTx, id: string, error: string | null): Promise<void> {
  await db.update(entryImports).set({ status: error ? 'failed' : 'done', error, rows: [], claimedAt: null, finishedAt: new Date() })
    .where(and(eq(entryImports.id, id), eq(entryImports.status, 'running')))
}

/**
 * Saves the next batch of an import's rows (the queue's handler), as the team member who started it. Skipped when the
 * import has done that batch or ended; handed back while another try has it claimed. Each row's progress is kept as
 * soon as it is saved; the next batch is queued at the end.
 */
export async function runImportBatch(ctx: ServiceContext, job: ImportJob, signal: AbortSignal): Promise<void> {
  const now = new Date()
  const stale = new Date(now.getTime() - IMPORT_CLAIM_MS)
  const [record] = await ctx.db.update(entryImports).set({ claimedAt: now })
    .where(and(eq(entryImports.id, job.id), eq(entryImports.batches, job.batches), eq(entryImports.status, 'running'), or(isNull(entryImports.claimedAt), lt(entryImports.claimedAt, stale))))
    .returning()
  if (!record) {
    const [claimed] = await ctx.db.select({ id: entryImports.id }).from(entryImports).where(and(eq(entryImports.id, job.id), eq(entryImports.batches, job.batches), eq(entryImports.status, 'running')))
    if (claimed) throw new QueueHandBack(HAND_BACK_MS, `The import ${job.id} runs a batch elsewhere; tried again later`)
    return
  }
  const member = record.createdBy ? (await teamMembersOf(ctx.db, [record.createdBy])).get(record.createdBy) : undefined
  if (!member?.active) return finish(ctx.db, record.id, 'The team member who started this import is no longer active')
  // As the member, with their role as it is now: what they may no longer do fails row by row.
  const as = Object.create(ctx, { actor: { value: actorOf(member), enumerable: true }, via: { value: 'admin', enumerable: true } }) as ServiceContext
  let model: Model
  try {
    model = resolveModel(record.collection)
  } catch (error) {
    if (isShadeError(error) && error.code === 'NOT_FOUND') return finish(ctx.db, record.id, 'The collection no longer exists')
    throw error
  }
  const columns = columnsOf(model, { format: record.format as ImportFile['format'], columns: record.columns })
  const batch = record.rows.slice(record.done, record.done + IMPORT_BATCH)
  const planned = await prepareRows(as, model, columns, record.format as ImportFile['format'], batch, record.locale ?? undefined)
  const guard = fieldGuardOf(as, model)
  for (const row of planned) {
    if (signal.aborted) {
      // A stop (decision 0002 point 15.3): the claim is let go, so the job given back goes on at once from this row.
      await ctx.db.update(entryImports).set({ claimedAt: null }).where(and(eq(entryImports.id, record.id), eq(entryImports.claimedAt, now)))
      signal.throwIfAborted()
    }
    const outcome = await saveRow(as, model, guard, row)
    const counts = outcome === 'created'
      ? { created: sql`${entryImports.created} + 1` }
      : outcome === 'updated'
        ? { updated: sql`${entryImports.updated} + 1` }
        : outcome === 'unchanged'
          ? { unchanged: sql`${entryImports.unchanged} + 1` }
          : { failed: sql`${entryImports.failed} + 1`, problems: sql`${entryImports.problems} || ${JSON.stringify([{ row: row.row, outcome: 'failed', issues: outcome.failed, values: row.values }])}::jsonb` }
    const kept = await ctx.db.update(entryImports).set({ done: sql`${entryImports.done} + 1`, ...counts })
      .where(and(eq(entryImports.id, record.id), eq(entryImports.claimedAt, now))).returning({ id: entryImports.id })
    // Another try took the import over (this one ran past its claim): it goes on from here.
    if (!kept.length) return
  }
  await inTransaction(ctx, async (tx) => {
    const [current] = await tx.db.update(entryImports).set({ batches: record.batches + 1, claimedAt: null })
      .where(and(eq(entryImports.id, record.id), eq(entryImports.claimedAt, now))).returning()
    if (!current) return
    if (current.done >= current.total) return finish(tx.db, current.id, null)
    await enqueue(tx.db, importQueue, { id: current.id, batches: current.batches }, { key: `import:${current.id}` })
    await afterCommit(tx, () => announceJobs(ctx))
  })
}

/** The batches' queue: one at a time per worker, tried again with backoff; past its tries the import is `failed`. */
export const importQueue = defineQueue<ImportJob>({
  name: 'entries.import',
  concurrency: 1,
  retries: 5,
  backoffMs: 30_000,
  timeoutMs: 55_000,
  handle: (ctx, job, { signal }) => runImportBatch(ctx, job, signal),
  giveUp: (ctx, job, error) => finish(ctx.db, job.id, errorText(error))
})

// ─── the result ───────────────────────────────────────────────────────────────────────────────────

function viewOf(record: ImportRecord, createdBy: { id: string, name: string } | null): EntryImportView {
  return {
    id: record.id,
    collection: record.collection,
    fileName: record.fileName,
    status: record.status as EntryImportView['status'],
    total: record.total,
    done: record.done,
    created: record.created,
    updated: record.updated,
    unchanged: record.unchanged,
    skipped: record.skipped,
    failed: record.failed,
    problems: record.problems.map(({ row, outcome, issues }): ImportProblem => ({ row, outcome, issues })),
    error: record.error,
    createdBy,
    createdAt: toIso(record.createdAt),
    finishedAt: toIsoOrNull(record.finishedAt)
  }
}

/** An import of `slug`, for the member who started it (or an admin). NOT_FOUND otherwise. */
async function readImport(ctx: ServiceContext, slug: string, id: string): Promise<ImportRecord> {
  // Read alone: a member whose role lost create or update since still sees how their import went.
  resolveModel(slug)
  assertCan(ctx.actor, `collections.${slug}.read` as Action)
  const key = normalizeUuid(id)
  const [record] = key ? await ctx.db.select().from(entryImports).where(and(eq(entryImports.id, key), eq(entryImports.collection, slug))) : []
  // The rows it skipped or could not save hold what was in the file: shown to whoever started it, and to admins.
  if (!record || (ctx.actor?.role !== 'admin' && record.createdBy !== ctx.actor?.id)) throw notFound({ key: 'entries.import.errors.notFound' }, 'Import not found')
  return record
}

/** An import's progress and result (decision 0005 point 15). Permission: read, and its own or an admin's. */
export async function getEntryImport(ctx: ServiceContext, slug: string, id: string): Promise<EntryImportView> {
  const record = await readImport(ctx, slug, id)
  const name = record.createdBy ? (await teamMembersOf(ctx.db, [record.createdBy])).get(record.createdBy)?.name : undefined
  return viewOf(record, record.createdBy && name !== undefined ? { id: record.createdBy, name } : null)
}

/**
 * The rows an import skipped or could not save, as CSV in SHADE's dialect (UTF-8 with a byte order mark, CRLF, formulas
 * guarded): the file's row number, its columns as the file had them (a JSON value as JSON), and the errors. Corrected,
 * it can be imported again.
 */
export async function entryImportProblemsCsv(ctx: ServiceContext, slug: string, id: string): Promise<string> {
  const record = await readImport(ctx, slug, id)
  const cell = (value: unknown) => (value === null || value === undefined ? '' : csvCell(typeof value === 'string' ? value : JSON.stringify(value)))
  const header = ['row', ...record.columns, 'errors']
  const lines = [...record.problems].sort((a, b) => a.row - b.row).map(problem => [
    String(problem.row),
    ...record.columns.map(name => cell(problem.values[name])),
    cell(problem.issues.map(found => (found.field ? `${found.field}: ${found.message}` : found.message)).join('; '))
  ].join(','))
  return `\uFEFF${[header.map(name => cell(name)).join(','), ...lines].map(line => `${line}\r\n`).join('')}`
}

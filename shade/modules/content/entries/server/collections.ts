import { buildEntrySchema, columnName, mergePatch } from '../shared/index.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { CreateEntryInput, EntryFilter, EntryListQuery, PublishEntryInput, SaveEntryInput, type Entry } from '../shared/entries.ts'
import type { Paginated, ValidationIssue } from '../../../../kernel/common.ts'
import { and, count, eq, inArray, ne, sql, type SQL } from 'drizzle-orm'
import * as z from 'zod'
import { stableJson } from '../../../../kernel/canonical-json.ts'
import { inTransaction, withDb, type ServiceContext } from '../../../../kernel/context.ts'
import { assertUnchangedSince, conflict, INVALID_INPUT, notFound, parseInput, validation } from '../../../../kernel/errors.ts'
import { normalizeUuid, pageOf } from '../../../../kernel/service-helpers.ts'
import { loadData, toColumns, writeLists, type Data, type ItemIds, type Row } from './mapping.ts'
import { hasTranslatable } from '../../fields/index.ts'
import { cleanTranslation, lineCountIssues, loadTranslations, translationSchema, writeTranslations, type Translations } from './translations.ts'
import { column, resolveModel, type Model } from './model.ts'
import { entryAiVersions } from './ai-versions.sql.ts'
import { assertRoom, assertTeamRoom } from '../../../../modules/operations/limits/server/index.ts'
// What entries count toward the entries limit (decision 0004 point 15).
import './limit-counts.ts'
import { orderSql, searchSql, whereSql } from './filters.ts'
import { fieldGuardOf, fillLocked, keepLocked, keptAs, keptTranslations, shown, visibleModel, type FieldGuard } from './field-rules.ts'
import { searchCondition } from './search-registry.ts'
import { holdDefaultLanguage, readLanguages } from '../../../settings/settings/server/index.ts'
import { altTextIssues } from './alt-text.ts'
import { collectReferences, findReferrers, missingReferenceIssues, writeEntryReferences } from './refs.ts'
import { deleteReferences } from '../../../../kernel/references/index.ts'
import { deletePersonalData, personalDataHash } from '../../../../kernel/personal-data/index.ts'
import type { PersonalDataKind } from '../../../../kernel/entities/index.ts'
import type { Vault } from '../../../../kernel/vault.ts'
import { holdsPersonalValue, scrubPersonalValues, writeEntryPersonalData } from './personal.ts'
import { bumpCounter } from '../../../../kernel/counters/index.ts'
import { hasPublishPrechecks, publishCheckIssues, runPublishPrechecks, type Prechecked } from './publish-checks.ts'
import { accountIdOf } from './announce.ts'
import { can, idColumn, keyOf, languageOf, lockRow, notTrashed, readEntries, trashedIds, readEntry, SINGLETON_ID, toEntry, withLanguageMeta, type Key } from './entry-rows.ts'
import { assertReferencesExist, assertSaveChecks, publishedSlugIssues, underData, validateData } from './validate.ts'
import { readVersion } from './versions.ts'
import { populate } from './published.ts'
import { trash } from './trash.ts'
import { assertWithinLimit, copyCreatorGroups, markLimited } from './entry-groups.ts'
import { emitEntryEvent } from './events.ts'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5). The entry erasure
// comes back through `registerEntryErasure`, so this import needs no cycle.
import { registerEntryErasure } from './kept-data.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

// The read side lives in versions.ts and published.ts; these are part of this service's front door.
export { compareEntryVersions, getEntryVersion, listEntryVersions } from './versions.ts'
export { getPublicEntry, listPublicEntries, listPublishedSummaries, type PublishedEntryListOptions } from './published.ts'
export { deleteEntry } from './trash.ts'

/*
 * Generic entry service for every collection (shade-docs: content/4.developers/2.collections.md).
 *
 * Shared rules for every function:
 * - Resolve the collection and its generated tables (`entries/model.ts`); unknown slug → NOT_FOUND.
 * - Permission: `assertCan(ctx.actor, 'collections.<slug>.<verb>')`.
 * - Storage model: the main table row is the working copy (typed columns + child tables); each save also
 *   inserts an immutable snapshot into `<slug>_versions` (+ mirrored child tables) and moves
 *   `latest_version_id`. Publishing points `published_version_id` at a snapshot. Collections with
 *   `drafts: false` write the main table only and are live immediately.
 * - Reading a row means: main/version row + child rows (ordered by position) + join-table ids, assembled
 *   into nested `data` (`entries/mapping.ts`, shared by every function).
 * - Writes run in one transaction: row, child tables (delete + insert in position order), join tables,
 *   snapshot, audit (`collections.<slug>.<verb>`, entry id, version id), and the event `entries.entry.<verb>`
 *   (decision 0014: subscribers and modules' `on` hear it; content delivery asks for the rebuild when published content
 *   changed, on the worker).
 * - Relation targets, media and linked pages must exist (VALIDATION listing the bad `data.<path>`s); the
 *   database's `restrict` foreign keys are the backstop, never the account-facing error.
 */

/*
 * List queries reach the services already parsed (routes decode `where` from its JSON string; MCP passes
 * objects), so the services re-validate the parsed shape with `where` as an object and `ids` as a list.
 */
const ParsedEntryListQuery = EntryListQuery.extend({ where: EntryFilter.optional(), ids: z.array(z.string().max(200)).max(1000).optional() })
export type EntryListOptions = z.input<typeof ParsedEntryListQuery>

/**
 * The latest version of an entry, its row locked `FOR SHARE` in `tx` until that commits: for what keeps a version to
 * publish later (a module's release item, schedule or review request, `versionsAwaitingPublish`). A save locks the row
 * `FOR UPDATE`, so it either commits first (and this reads the version it made) or waits until what keeps the version
 * is committed (and its save checks see it): a save never misses a version about to be kept. Null when the entry has
 * no row or its collection no drafts. No permission check: the caller has made it.
 */
export async function lockLatestVersion(ctx: DataContext, slug: string, id: string): Promise<string | null> {
  const model = resolveModel(slug)
  if (!model.drafts) return null
  const rows = await db(ctx).select().from(model.main.table).where(and(eq(idColumn(model), keyOf(model, id)), notTrashed(model))).for('share') as Row[]
  return (rows[0]?.latestVersionId as string | null | undefined) ?? null
}

/** The field of a unique violation (`fieldOf`: the constraint is a field's own, or its translation's), or null when `error` is none. */
function uniqueViolation(model: Model, error: unknown): { field: Model['fields'][number] | undefined, own: boolean } | null {
  for (let e: unknown = error; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    const pg = e as { code?: string, constraint_name?: string }
    if (pg.code !== '23505') continue
    const own = model.fields.find(f => pg.constraint_name === `${columnName(model.slug)}_${columnName(f.name)}_unique`)
    return { field: own ?? model.fields.find(f => pg.constraint_name === `${columnName(model.slug)}_locales_locale_${columnName(f.name)}_unique`), own: !!own }
  }
  return null
}

/** CONFLICT for a unique violation, naming the field when the constraint is known. */
function uniqueConflict(model: Model, error: unknown): never | void {
  const violation = uniqueViolation(model, error)
  if (!violation) return
  const { field } = violation
  throw conflict(field ? `Another ${model.config.labels.singular.toLowerCase()} already uses this ${field.label.toLowerCase()}` : 'This value must be unique')
}

/**
 * CONFLICT naming the trash when the entry holding the value of a field's own unique violation is in the trash (decision
 * 0008 point 14: a trashed entry keeps its values, so restoring it never clashes); `uniqueConflict`'s otherwise.
 */
async function uniqueConflictIn(tx: DbOrTx, model: Model, data: Data, error: unknown): Promise<void> {
  const violation = uniqueViolation(model, error)
  if (!violation) return
  const { field, own } = violation
  const value = field ? data[field.name] : undefined
  if (field && own && value !== null && value !== undefined) {
    const holders = await tx.select({ id: idColumn(model) }).from(model.main.table).where(eq(column(model.main.table, columnName(field.name)), value)) as { id: Key }[]
    if ((await trashedIds(tx, model.slug, holders.map(holder => String(holder.id)))).size) {
      const item = model.config.labels.singular.toLowerCase()
      throw conflict({ key: 'entries.errors.uniqueInTrash', params: { item, field: field.label.toLowerCase() } }, `A ${item} in the trash already uses this ${field.label.toLowerCase()}. Restore it or delete it forever first.`)
    }
  }
  uniqueConflict(model, error)
}

/** Inserts a snapshot of `data` (+ child tables) with every language's text, and returns its id. */
export async function insertSnapshot(tx: DbOrTx, model: Model, key: Key, data: Data, translations: Translations, note: string | null, authorId: string | null): Promise<string> {
  const versions = model.versions!
  const [row] = await tx.insert(versions.table)
    .values({ ...toColumns(model.fields, data), parentId: key, versionNote: note, versionAuthorId: authorId } as never)
    .returning({ id: column(versions.table, 'id') }) as { id: string }[]
  const ids = await writeLists(tx, versions, model.fields, row!.id, data)
  if (Object.keys(translations).length) await writeTranslations(tx, versions, model.fields, row!.id, translations, ids)
  return row!.id
}

/** Writes the working copy (insert or update) and its child tables; with drafts also a snapshot. Returns the version id. */
async function writeEntry(
  tx: DbOrTx,
  ctx: ServiceContext,
  model: Model,
  key: Key | null,
  data: Data,
  note: string | null,
  /** Replace every language's text with these (language saves, restores); otherwise it stays as it is. */
  translations?: Translations
): Promise<{ key: Key, versionId: string | null }> {
  const accountId = accountIdOf(ctx)
  const columns = toColumns(model.fields, data)
  const fresh = key === null || (model.singleton && !(await lockRow(tx, model, key)))
  try {
    // In a savepoint: after a unique violation the transaction can still ask whether the trash holds the value.
    key = await tx.transaction(async (savepoint) => {
      if (!fresh) {
        await savepoint.update(model.main.table).set({ ...columns, updatedBy: accountId } as never).where(eq(idColumn(model), key!))
        return key!
      }
      const values = { ...columns, createdBy: accountId, updatedBy: accountId, ...(model.singleton ? { id: SINGLETON_ID } : {}) }
      const [row] = await savepoint.insert(model.main.table).values(values as never).returning({ id: idColumn(model) }) as { id: Key }[]
      return row!.id
    })
  } catch (error) {
    await uniqueConflictIn(tx, model, data, error)
    throw error
  }
  const ids: ItemIds = await writeLists(tx, model.main, model.fields, key, data)
  if (translations) await writeTranslations(tx, model.main, model.fields, key, translations, ids)
  // The references index (RS5f): the working copy's references, in this transaction, from the fields that refer.
  await writeEntryReferences(tx, model.slug, String(key), 'latest', model.fields, data)
  // The personal-data index (RS5g): the working copy's personal values, in this transaction, from the fields marked `personal`.
  await writeEntryPersonalData(tx, ctx.vault, model.slug, String(key), 'latest', model.fields, data)
  if (!model.versions) return { key, versionId: null }
  const current = hasTranslatable(model.fields)
    ? (await loadTranslations(tx, model.main, model.fields, [{ id: key }]))[0]!
    : {}
  const versionId = await insertSnapshot(tx, model, key, data, current, note, accountId)
  // What counts as an AI change is decided now, by who writes it, not later by the author's role (decision editorial:0001 point 10).
  if (ctx.actor?.role === 'ai') await tx.insert(entryAiVersions).values({ collection: model.slug, versionId })
  await tx.update(model.main.table).set({ latestVersionId: versionId } as never).where(eq(idColumn(model), key))
  return { key, versionId }
}

/**
 * Erases the personal values whose hash is in `hashes` from the entry's copy `state`, in the caller's transaction
 * (privacy's erase, RS5g): the working copy (`latest`) is rewritten through `writeEntry`, so its new version and its
 * index rows go with it; the published version (`published`) is scrubbed in place, its index rows rewritten with it.
 * Returns whether anything was erased.
 */
export async function eraseEntryPersonalData(tx: DbOrTx, ctx: ServiceContext, slug: string, id: string, state: 'latest' | 'published', hashes: Set<string>, vault: Vault): Promise<boolean> {
  const model = resolveModel(slug)
  const key = keyOf(model, id)
  const match = (kind: PersonalDataKind, value: string) => hashes.has(personalDataHash(vault, kind, value))
  if (state === 'latest') {
    const row = await lockRow(tx, model, key)
    if (!row) return false
    const [data] = await loadData(tx, model.main, model.fields, [row])
    if (!data || !holdsPersonalValue(model.fields, data, match)) return false
    scrubPersonalValues(model.fields, data, match)
    const translations = hasTranslatable(model.fields) ? (await loadTranslations(tx, model.main, model.fields, [{ id: key }]))[0] ?? {} : undefined
    if (translations) for (const translation of Object.values(translations)) scrubPersonalValues(model.fields, translation, match)
    await writeEntry(tx, ctx, model, key, data, 'Erased on the person’s request', translations)
    return true
  }
  const row = await lockRow(tx, model, key)
  if (!row || !model.versions) return false
  const versionId = row.publishedVersionId as string | null
  if (!versionId) return false
  const versions = model.versions
  const versionRows = await tx.select().from(versions.table)
    .where(and(eq(column(versions.table, 'id'), versionId), eq(column(versions.table, 'parent_id'), key))) as Row[]
  if (!versionRows[0]) return false
  const [snapshot] = await loadData(tx, versions, model.fields, versionRows)
  if (!snapshot || !holdsPersonalValue(model.fields, snapshot, match)) return false
  scrubPersonalValues(model.fields, snapshot, match)
  await tx.update(versions.table).set({ ...toColumns(model.fields, snapshot) } as never).where(eq(column(versions.table, 'id'), versionId))
  const ids = await writeLists(tx, versions, model.fields, versionId, snapshot)
  const translations = hasTranslatable(model.fields) ? (await loadTranslations(tx, versions, model.fields, versionRows))[0] ?? {} : {}
  for (const translation of Object.values(translations)) scrubPersonalValues(model.fields, translation, match)
  if (Object.keys(translations).length) await writeTranslations(tx, versions, model.fields, versionId, translations, ids)
  // The personal-data index (RS5g): the published version's scrubbed values, in this transaction.
  await writeEntryPersonalData(tx, vault, slug, String(key), 'published', model.fields, snapshot)
  return true
}

// kept-data.ts's personal-data erase calls this (registered, not imported, to keep the imports acyclic).
registerEntryErasure(eraseEntryPersonalData)

/** Default data of a new entry (every field's default). */
const defaultData = (model: Model): Data => buildEntrySchema(model.config, 'draft').parse({}) as Data

// ─── admin API ────────────────────────────────────────────────────────────────────────────────────

/**
 * Lists working copies (admin).
 * - Permission: read. Validated with `EntryListQuery`.
 * - `where`: each `{ path: { op: value } }` becomes a SQL condition on the matching column (`entries/filters.ts`);
 *   unknown paths, JSON columns and type mismatches → VALIDATION. `contains` → ILIKE. `in`/`nin` take arrays.
 * - `status`: `draft` / `published` / `any`. `search` is a full-text search (decision 0008 point 12; the entries' own text filter while the search feature is off).
 * - `sort`: field path with optional `-`; default the collection's `admin.defaultSort` or `-updatedAt`.
 * - `depth` > 0: relation ids replaced with `{ id, collection, data }` of the related working copies (no N+1).
 * - Singletons: VALIDATION — use `getSingleton`.
 */
export async function listEntries(ctx: ServiceContext, slug: string, query: EntryListOptions): Promise<Paginated<Entry>> {
  const model = resolveModel(slug)
  can(ctx, model, 'read')
  return list(ctx, model, query)
}

async function list(ctx: ServiceContext, model: Model, query: EntryListOptions): Promise<Paginated<Entry>> {
  const parsed = parseInput(ParsedEntryListQuery, query)
  if (model.singleton) throw validation({ key: 'entries.errors.singletonGet', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} is a single entry: use getSingleton`)
  const table = model.main.table
  // What the actor's role hides is never filtered, sorted or searched on (decision 0010 point 18): the search index
  // holds every field, so such a list searches with its own text filter, over the fields the actor sees.
  const guard = fieldGuardOf(ctx, model)
  const visible = visibleModel(guard, model)
  const found = guard.hidden.size
    ? { condition: parsed.search ? searchSql(visible, table, parsed.search) ?? sql`false` : undefined, order: undefined }
    : await searchCondition(db(ctx), model, model, table, parsed.search, { scope: 'working', language: (await readLanguages(ctx)).default })
  const conditions: (SQL | undefined)[] = [whereSql(visible, table, parsed.where), found.condition, notTrashed(model)]
  // Only the entries named (a module's column filter, E4 point 3): ids that are no entry's match nothing.
  if (parsed.ids) {
    const keys = parsed.ids.map(id => normalizeUuid(id)).filter((key): key is string => !!key)
    conditions.push(keys.length ? inArray(idColumn(model), keys) : sql`false`)
  }
  if (parsed.status !== 'any') {
    if (!model.drafts) {
      if (parsed.status === 'draft') return { items: [], total: 0, page: parsed.page, perPage: parsed.perPage }
    } else {
      conditions.push(eq(column(table, 'status'), parsed.status))
    }
  }
  const where = and(...conditions)
  // A search without a sort lists the best match first.
  // A default sort on a hidden field gives way to the last saved first.
  const defaultSort = model.config.admin?.defaultSort
  const sortable = defaultSort && !guard.hidden.has(defaultSort.replace(/^-/, '').split('.')[0]!) ? defaultSort : undefined
  const order = found.order && !parsed.sort ? [found.order] : orderSql(visible, table, table, parsed.sort ?? sortable ?? '-updatedAt', idColumn(model))
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    db(ctx).select().from(table).where(where).orderBy(...order).limit(limit).offset(offset) as Promise<Row[]>,
    db(ctx).select({ value: count() }).from(table).where(where)
  ])
  // The entries the actor's role may view but not change are marked (decision 0010 point 19).
  const items = (await markLimited(ctx, db(ctx), model, await readEntries(db(ctx), model, rows))).map(entry => shown(guard, entry))
  await populate(ctx, visible.fields, items.map(item => item.data), parsed.depth, false)
  return { items, total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/** One working copy with `meta.hasUnpublishedChanges`. Permission: read. NOT_FOUND. */
export async function getEntry(ctx: ServiceContext, slug: string, id: string, options: { depth?: number, locale?: string } = {}): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'read')
  return readOne(ctx, model, id, options)
}

async function readOne(ctx: ServiceContext, model: Model, id: string, options: { depth?: number, locale?: string } = {}): Promise<Entry> {
  const key = keyOf(model, id)
  const found = await readEntry(db(ctx), model, key, await languageOf(ctx, options.locale))
  if (!found) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
  const guard = fieldGuardOf(ctx, model)
  const entry = shown(guard, (await markLimited(ctx, db(ctx), model, [found]))[0]!)
  await populate(ctx, visibleModel(guard, model).fields, [entry.data], Math.min(Math.max(options.depth ?? 0, 0), 2), false)
  return withLanguageMeta(entry)
}

/**
 * What refers to this entry ("who uses this entry", RS5f, decision 0008 point 9 as amended): the entries — in their
 * working copies or published versions — of every collection that refer to it, read from the references index in one
 * query. Permission: read. NOT_FOUND. Entries in the trash are named "(in the trash)".
 */
export async function getEntryReferrers(ctx: ServiceContext, slug: string, id: string): Promise<{ referrers: string[] }> {
  const model = resolveModel(slug)
  can(ctx, model, 'read')
  const key = keyOf(model, id)
  if (!(await readEntry(db(ctx), model, key))) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
  return { referrers: await findReferrers(db(ctx), slug, String(key)) }
}

/**
 * The single entry of a singleton collection. Permission: read.
 * No row yet → an entry built from field defaults with `meta.latestVersionId = null` (not NOT_FOUND).
 */
export async function getSingleton(ctx: ServiceContext, slug: string, options: { locale?: string } = {}): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'read')
  return readSingleton(ctx, model, options)
}

async function readSingleton(ctx: ServiceContext, model: Model, options: { locale?: string } = {}): Promise<Entry> {
  if (!model.singleton) throw validation({ key: 'entries.errors.notSingleton', params: { items: model.config.labels.plural } }, `${model.config.labels.plural} is not a single entry`)
  const guard = fieldGuardOf(ctx, model)
  const entry = await readEntry(db(ctx), model, SINGLETON_ID, await languageOf(ctx, options.locale))
  if (entry) return withLanguageMeta(shown(guard, entry))
  const now = new Date()
  return shown(guard, toEntry(model, { id: SINGLETON_ID, status: 'draft', createdAt: now, updatedAt: now }, defaultData(model)))
}

/**
 * Creates an entry.
 * - Permission: create. Validates `input.data` with `buildEntrySchema(collection, 'draft')` (`'publish'` for
 *   collections without drafts, which are live at once). Checks relation/media/page targets. Unique violations →
 *   CONFLICT naming the field.
 * - Inserts the main row + children + first snapshot (note `input.note ?? 'Created'`). Singletons: VALIDATION.
 */
export async function createEntry(ctx: ServiceContext, slug: string, input: z.input<typeof CreateEntryInput>): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'create')
  return create(ctx, model, input)
}

/**
 * What a create writes, as the actor sent it (`raw`): validated, with the fields the actor's role locks at their
 * defaults (decision 0010 point 18; sent otherwise, VALIDATION). Singletons: VALIDATION.
 */
async function createdData(ctx: ServiceContext, model: Model, guard: FieldGuard, raw: unknown): Promise<Data> {
  if (model.singleton) throw validation({ key: 'entries.errors.singletonSave', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} is a single entry: save it instead`)
  // A field the actor's role locks starts as its default (decision 0010 point 18); sent otherwise, the create is refused.
  const defaults = guard.locked.size ? defaultData(model) : {}
  const validated = await validateData(ctx, db(ctx), model, fillLocked(guard, raw, defaults), model.drafts ? 'draft' : 'publish', { storedData: async () => undefined })
  return keepLocked(guard, raw, validated, defaults)
}

/** What a save of `key` in the default language writes, as the actor sent it (`raw`): validated, the locked fields as stored. */
async function savedData(ctx: ServiceContext, model: Model, guard: FieldGuard, key: Key, raw: unknown): Promise<Data> {
  const stored = async () => (await readEntry(db(ctx), model, key))?.data
  // The fields the actor's role locks keep what they hold (decision 0010 point 18): left out, they are filled in from the
  // entry as stored; sent changed (or sent at all, when hidden), the save is refused. The write takes them again from
  // the row it locks.
  const kept = guard.locked.size ? (await stored()) ?? defaultData(model) : {}
  const validated = await validateData(ctx, db(ctx), model, fillLocked(guard, raw, kept), model.drafts ? 'draft' : 'publish', { entryId: String(key), storedData: stored })
  return keepLocked(guard, raw, validated, kept)
}

/**
 * A language's text as a language save writes it (`raw`, that language's translation): checked, cleaned against the
 * entry's `data`, the locked fields as `kept` (that language's stored text) holds them. VALIDATION otherwise.
 */
function languageText(model: Model, guard: FieldGuard, raw: unknown, data: Data, kept: Data): Data {
  const parsed = translationSchema(model.fields, 'draft').safeParse(raw)
  if (!parsed.success) throw validation(INVALID_INPUT, 'Invalid input', underData(parsed.error))
  // The fields the actor's role locks keep this language's text as it is (decision 0010 point 18).
  const translation = keepLocked(guard, raw, cleanTranslation(model.fields, data, parsed.data as Data), kept)
  const lineIssues = lineCountIssues(model.fields, data, translation)
  if (lineIssues.length) throw validation(INVALID_INPUT, 'Invalid input', lineIssues.map(issue => ({ ...issue, path: `data.${issue.path}` })))
  return translation
}

/**
 * The unique fields of `data` (top level, the default language) whose value another entry holds: with the trash's own
 * message when that entry is in the trash (decision 0008 point 14). For a check that writes nothing; the write itself
 * has the database's constraint.
 */
async function uniqueIssues(db: DbOrTx, model: Model, key: Key | null, data: Data): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = []
  const item = model.config.labels.singular.toLowerCase()
  for (const field of model.fields) {
    const value = data[field.name]
    if (!field.unique || value === null || value === undefined) continue
    const holders = await db.select({ id: idColumn(model) }).from(model.main.table)
      .where(and(eq(column(model.main.table, columnName(field.name)), value), key === null ? undefined : ne(idColumn(model), key))) as { id: Key }[]
    if (!holders.length) continue
    const params = { item, field: field.label.toLowerCase() }
    issues.push((await trashedIds(db, model.slug, holders.map(holder => String(holder.id)))).size
      ? { path: `data.${field.name}`, message: `A ${item} in the trash already uses this ${params.field}. Restore it or delete it forever first.`, key: 'entries.errors.uniqueInTrash', params }
      : { path: `data.${field.name}`, message: `Another ${item} already uses this ${params.field}`, key: 'entries.errors.uniqueTaken', params })
  }
  return issues
}

/** What a write checks in its transaction, checked on the database as it is: save checks, references, unique values. */
async function assertWritable(ctx: ServiceContext, model: Model, key: Key | null, data: Data): Promise<void> {
  await assertSaveChecks(ctx, db(ctx), model, key, data)
  await assertReferencesExist(db(ctx), model, data)
  const issues = await uniqueIssues(db(ctx), model, key, data)
  if (issues.length) throw validation(INVALID_INPUT, 'Invalid input', issues)
}

/**
 * Checks a create (`id` null) or a save of entry `id` (with `locale`: that language's text) as `createEntry` and
 * `saveEntry` would make it, writing nothing: the permission, the data, the field rules of the actor's role, the save
 * checks, the references and the unique values. Throws what the write would refuse with (a unique value as VALIDATION
 * on its field, not the write's CONFLICT); returns the data (or the language's text) it would write. For an import's dry
 * run (decision 0008 point 15); limits are the caller's, which counts its creates.
 */
export async function checkEntryWrite(ctx: ServiceContext, slug: string, id: string | null, input: { data: unknown, locale?: string | undefined }): Promise<Data> {
  const model = resolveModel(slug)
  can(ctx, model, id === null ? 'create' : 'update')
  const guard = fieldGuardOf(ctx, model)
  if (id === null) {
    const data = await createdData(ctx, model, guard, input.data)
    await assertWritable(ctx, model, null, data)
    return data
  }
  const key = keyOf(model, id)
  const locale = await languageOf(ctx, input.locale)
  const rows = await db(ctx).select().from(model.main.table).where(and(eq(idColumn(model), key), notTrashed(model))) as Row[]
  if (!rows[0]) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
  // An edit, in any language: within the actor's entry limit (decision 0010 point 19), as the save checks it.
  await assertWithinLimit(ctx, db(ctx), model, key, rows[0].createdBy as string | null, 'update')
  if (locale) {
    const [data] = await loadData(db(ctx), model.main, model.fields, rows)
    const [translations] = await loadTranslations(db(ctx), model.main, model.fields, rows)
    return languageText(model, guard, input.data, data!, translations![locale] ?? {})
  }
  const data = await savedData(ctx, model, guard, key, input.data)
  await assertWritable(ctx, model, key, data)
  return data
}

async function create(ctx: ServiceContext, model: Model, input: z.input<typeof CreateEntryInput>): Promise<Entry> {
  const { data: raw, note } = parseInput(CreateEntryInput, input)
  const guard = fieldGuardOf(ctx, model)
  const data = await createdData(ctx, model, guard, raw)

  const entry = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // Its text is in the default language: that doesn't change until this entry is stored (or not).
    await holdDefaultLanguage(withDb(ctx, tx))
    // The instance's limits (decision 0004 point 15): one more entry, and the database for what the team creates.
    await assertRoom(withDb(ctx, tx), 'entries')
    await assertTeamRoom(withDb(ctx, tx), ctx.actor)
    await assertSaveChecks(ctx, tx, model, null, data)
    await assertReferencesExist(tx, model, data)
    const { key } = await writeEntry(tx, ctx, model, null, data, note ?? 'Created')
    // The entries counter (RS5h): one more entry of this collection, in the write's transaction.
    await bumpCounter(tx, model.slug, 'entries', 1)
    // It belongs to its creator's groups, as they are now (decision 0010 point 19).
    await copyCreatorGroups(tx, ctx, model, key)
    // Audited by the `entries.entry.saved` event's audit line (events.ts): `collections.<slug>.create`.
    const created = (await readEntry(tx, model, key))!
    await emitEntryEvent(withDb(ctx, tx), 'saved', model, created, created.meta.latestVersionId, 'create')
    return created
  })
  return shown(guard, entry)
}

/**
 * Saves the working copy and a new snapshot.
 * - Permission: update. Locks the main row (FOR UPDATE); CONFLICT when `latest_version_id ≠ baseVersionId`, and
 *   without drafts CONFLICT `common.errors.changedMeanwhile` when `updated_at ≠ baseUpdatedAt` (when given; CP1).
 * - Validates with `buildEntrySchema(collection, 'draft')` (`'publish'` without drafts); unchanged data → returns
 *   the entry without a snapshot (autosave must not flood history).
 * - Singletons: `id` is `"1"`; the row is created on first save.
 * - The event `entries.entry.saved`. The published version is untouched.
 */
export async function saveEntry(ctx: ServiceContext, slug: string, id: string, input: z.input<typeof SaveEntryInput>): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'update')
  return save(ctx, model, id, input)
}

/**
 * Patches the working copy (RS5b): only the fields `input.data` sends change, the rest keep what they hold — the patch
 * is merged over the stored data (over the stored translation of `locale`) and then saved as a save is, with the
 * same permission, field rules, checks, conflict rules and event.
 */
export async function patchEntry(ctx: ServiceContext, slug: string, id: string, input: z.input<typeof SaveEntryInput>): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'update')
  const { data: raw, locale, ...rest } = parseInput(SaveEntryInput, input)
  const key = keyOf(model, id)
  const language = await languageOf(ctx, locale)
  if (language) {
    const rows = await db(ctx).select().from(model.main.table).where(and(eq(idColumn(model), key), notTrashed(model))) as Row[]
    if (!rows[0]) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
    const [translations] = await loadTranslations(db(ctx), model.main, model.fields, rows)
    return save(ctx, model, id, { ...rest, locale, data: mergePatch((translations?.[language] ?? {}) as Data, raw as Data) })
  }
  const stored = await readEntry(db(ctx), model, key)
  if (!stored) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
  return save(ctx, model, id, { ...rest, data: mergePatch(stored.data, raw as Data) })
}

async function save(ctx: ServiceContext, model: Model, id: string, input: z.input<typeof SaveEntryInput>): Promise<Entry> {
  const key = keyOf(model, id)
  const { data: raw, baseVersionId, baseUpdatedAt, note, locale: requested } = parseInput(SaveEntryInput, input)
  const base = { versionId: baseVersionId, updatedAt: baseUpdatedAt }
  const locale = await languageOf(ctx, requested)
  const guard = fieldGuardOf(ctx, model)
  if (locale) return saveLanguage(ctx, model, key, locale, raw, base, note ?? null, guard)
  const data = await savedData(ctx, model, guard, key, raw)
  return shown(guard, await saveData(ctx, model, key, data, base, note ?? null, 'update', {}, guard))
}

/** What the editor started from: the latest version with drafts, the last save's time without (concurrency pass CP1). */
interface Base {
  versionId: string | null
  updatedAt?: string | null
}

/**
 * CONFLICT when someone else saved the entry since the editor read it (`row` locked; none for a singleton's first save):
 * with drafts `changedElsewhere` on the version, without them the house `changedMeanwhile` on `updated_at`.
 */
function assertBase(model: Model, row: Row | undefined, base: Base): void {
  if (!model.drafts) {
    // A singleton not stored yet has nothing to compare: the editor's `updatedAt` was made up for its defaults.
    if (row) assertUnchangedSince(base.updatedAt, row.updatedAt as Date)
    return
  }
  if (((row?.latestVersionId as string | null | undefined) ?? null) !== (base.versionId?.toLowerCase() ?? null)) {
    throw conflict({ key: 'entries.errors.changedElsewhere', params: { item: model.config.labels.singular.toLowerCase() } }, `This ${model.config.labels.singular.toLowerCase()} was changed by someone else. Reload to see their changes.`)
  }
}

/**
 * Saves the text of another language (decision 0008): `raw` is that language's translation (translatable fields
 * only). Same guard as a save; the entry's structure and default-language text stay as they are; a new snapshot holds
 * every language. Unchanged → no snapshot.
 */
async function saveLanguage(ctx: ServiceContext, model: Model, key: Key, locale: string, raw: unknown, base: Base, note: string | null, guard: FieldGuard): Promise<Entry> {
  let changed = false
  const entry = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const row = await lockRow(tx, model, key)
    if (!row) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
    await assertWithinLimit(ctx, tx, model, key, row.createdBy as string | null, 'update')
    assertBase(model, row, base)
    const [data] = await loadData(tx, model.main, model.fields, [row])
    const [translations] = await loadTranslations(tx, model.main, model.fields, [row])
    const translation = languageText(model, guard, raw, data!, translations![locale] ?? {})
    if (stableJson(translation) !== stableJson(translations![locale] ?? {})) {
      const next: Translations = Object.fromEntries(Object.entries(translations!).filter(([code]) => code !== locale))
      if (Object.keys(translation).length) next[locale] = translation
      try {
        await writeEntry(tx, ctx, model, key, data!, note ?? `Translated (${locale})`, next)
        // Audited by the `entries.entry.saved` event's audit line (events.ts): `collections.<slug>.update`.
      } catch (error) {
        uniqueConflict(model, error)
        throw error
      }
      changed = true
    }
    const read = (await readEntry(tx, model, key, locale))!
    if (changed) await emitEntryEvent(withDb(ctx, tx), 'saved', model, withLanguageMeta(read), read.meta.latestVersionId, 'update')
    return read
  })
  // Without drafts the translation is public at once, as a save is.
  return withLanguageMeta(shown(guard, entry))
}

/** Shared by `saveEntry` and `restoreEntryVersion`: guard, compare, write, audit, hook. */
async function saveData(
  ctx: ServiceContext,
  model: Model,
  key: Key,
  data: Data,
  base: Base,
  note: string | null,
  verb: 'update' | 'restore',
  auditMeta: Record<string, unknown>,
  /** The fields the actor's role locks (decision 0010 point 18): written as the locked row holds them. */
  guard: FieldGuard,
  /** Restores: every language's text of the restored snapshot. */
  translations?: Translations
): Promise<Entry> {
  const entry = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const row = await lockRow(tx, model, key)
    if (!row && !model.singleton) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
    // Saving and restoring a version are edits: within the actor's entry limit (decision 0010 point 19).
    if (row) await assertWithinLimit(ctx, tx, model, key, row.createdBy as string | null, 'update')
    assertBase(model, row, base)
    if (row) {
      const [current] = await loadData(tx, model.main, model.fields, [row])
      const currentText: Translations = hasTranslatable(model.fields) ? (await loadTranslations(tx, model.main, model.fields, [row]))[0] ?? {} : {}
      data = keptAs(guard, data, current!)
      if (translations) translations = keptTranslations(guard, translations, currentText)
      // Nothing to save when the data, and on a restore every language's text, are as they are now.
      const sameText = !translations || stableJson(currentText) === stableJson(translations)
      if (stableJson(current) === stableJson(data) && sameText) return toEntry(model, row, current!)
    }
    await assertSaveChecks(ctx, tx, model, row ? key : null, data)
    await assertReferencesExist(tx, model, data)
    await writeEntry(tx, ctx, model, row ? key : model.singleton ? key : null, data, note, translations)
    // Audited by the `entries.entry.saved` event's audit line (events.ts): `collections.<slug>.<change>`.
    const saved = (await readEntry(tx, model, key))!
    await emitEntryEvent(withDb(ctx, tx), 'saved', model, saved, saved.meta.latestVersionId, verb)
    return saved
  })
  return entry
}

/**
 * Publishes a snapshot (default: latest).
 * - Permission: publish. Re-validates the snapshot with `buildEntrySchema(collection, 'publish')` — drafts may be
 *   incomplete, published content may not — including every json field's check (stage `publish`), the existence of
 *   every reference, and the alt-text rule for images.
 * - The collection's module prechecks (`publishPrechecks`) run first, outside the transaction, on the version being
 *   published; its publish checks run in the transaction with what they gave. CONFLICT when the entry was saved in
 *   between and no version was named (the latest is then another one than was checked).
 * - Sets `published_version_id`, `published_at`, `status = 'published'`. Requests a rebuild when the collection
 *   has `publicApi`. The event `entries.entry.published`. Collections without drafts: VALIDATION (they are always live).
 */
export async function publishEntry(ctx: ServiceContext, slug: string, id: string, input: z.input<typeof PublishEntryInput>): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'publish')
  return publish(ctx, model, id, input)
}

/**
 * The version a publish puts live (`requested`, else the latest), with its data validated for publishing. `lock`: the
 * entry's row is read `FOR UPDATE`, in the publish's transaction; without, it is read as it is (the prechecks).
 */
async function versionToPublish(ctx: ServiceContext, db: DbOrTx, model: Model, key: Key, requested: string | undefined, lock: boolean): Promise<{ versionId: string, data: Data }> {
  const versions = model.versions!
  const row = lock ? await lockRow(db, model, key) : (await db.select().from(model.main.table).where(and(eq(idColumn(model), key), notTrashed(model))) as Row[])[0]
  if (!row) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
  // Publishing (its prechecks too, and a module's publish through `publishMany`) is within the actor's entry limit.
  await assertWithinLimit(ctx, db, model, key, row.createdBy as string | null, 'publish')
  const versionId = requested?.toLowerCase() ?? (row.latestVersionId as string | null)
  if (!versionId) throw validation({ key: 'common.errors.nothingToPublish' }, 'Nothing to publish yet: save first')
  const versionRows = await db.select().from(versions.table)
    .where(and(eq(column(versions.table, 'id'), versionId), eq(column(versions.table, 'parent_id'), key))) as Row[]
  if (!versionRows[0]) throw notFound({ key: 'common.errors.versionNotFound' }, 'Version not found')
  const [snapshot] = await loadData(db, versions, model.fields, versionRows)
  // Its json fields' checks run again, at the publish stage.
  return { versionId, data: await validateData(ctx, db, model, snapshot, 'publish', { entryId: String(key) }) }
}

/**
 * Runs the modules' prechecks of a publish (`PublishPrecheck`, decision 0012) on the version it would put live, before
 * and outside its transaction: null when the collection has none. Permission: publish.
 */
export async function precheckPublish(ctx: ServiceContext, slug: string, id: string, input: z.input<typeof PublishEntryInput>): Promise<Prechecked | null> {
  const model = resolveModel(slug)
  can(ctx, model, 'publish')
  return precheck(ctx, model, id, input)
}

async function precheck(ctx: ServiceContext, model: Model, id: string, input: z.input<typeof PublishEntryInput>): Promise<Prechecked | null> {
  if (!model.versions || !hasPublishPrechecks(model.slug)) return null
  const key = keyOf(model, id)
  const { versionId: requested } = parseInput(PublishEntryInput, input)
  const { versionId, data } = await versionToPublish(ctx, db(ctx), model, key, requested, false)
  return runPublishPrechecks(model.slug, { id: String(key), versionId, data }, ctx)
}

/**
 * `publishEntry` with the prechecks a caller ran before a transaction of its own (`precheckPublish`; `publishMany`, before
 * its one transaction): core's own publishing routes only, never the SDK.
 */
export async function publishEntryPrechecked(ctx: ServiceContext, slug: string, id: string, input: z.input<typeof PublishEntryInput>, prechecked: Prechecked | null): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'publish')
  return publish(ctx, model, id, input, prechecked)
}

/**
 * Publishes as `publishEntry` says. The modules' prechecks run first, outside the transaction (`given`, else here), so
 * slow work (the website's accessibility check in a worker thread) holds no connection and no row lock; inside it,
 * the version must still be the one they checked: an entry saved meanwhile and published without naming a version
 * refuses with CONFLICT.
 */
async function publish(ctx: ServiceContext, model: Model, id: string, input: z.input<typeof PublishEntryInput>, given?: Prechecked | null): Promise<Entry> {
  const slug = model.slug
  const key = keyOf(model, id)
  const { versionId: requested, note } = parseInput(PublishEntryInput, input)
  if (!model.versions) throw validation({ key: 'entries.errors.liveWhenSaved', params: { items: model.config.labels.plural } }, `${model.config.labels.plural} are live as soon as they are saved`)
  const prechecked = given !== undefined ? given : await precheck(ctx, model, id, input)

  const entry = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const { versionId, data } = await versionToPublish(ctx, tx, model, key, requested, true)
    const live = await readEntry(tx, model, key)
    const already = live?.meta.status === 'published' && live.meta.publishedVersionId === versionId
    if (prechecked && prechecked.versionId !== versionId) {
      throw conflict({ key: 'entries.errors.savedWhileChecked' }, 'This was saved again while it was being checked: publish it again')
    }
    // Already live as it is: its own data has not changed, so only the collection's checks run (a module's check may do
    // its work on a publish, such as compiling the site's styles, or refuse), and nothing else changes: its time,
    // audit and event stay as they were.
    const dataIssues = async () => {
      const refs = collectReferences(model.fields, data)
      return [
        ...await missingReferenceIssues(tx, refs),
        ...await altTextIssues(tx, refs),
        ...await publishedSlugIssues(tx, model, key, versionId, data)
      ]
    }
    const issues = [
      ...(already ? [] : await dataIssues()),
      ...await publishCheckIssues(tx, slug, { id: String(key), data }, ctx, prechecked ?? undefined)
    ]
    if (issues.length) throw validation({ key: 'entries.errors.cannotPublishYet' }, 'This version cannot be published yet', issues)
    if (already) return live

    await tx.update(model.main.table)
      .set({ publishedVersionId: versionId, publishedAt: new Date(), status: 'published', updatedBy: accountIdOf(ctx) } as never)
      .where(eq(idColumn(model), key))
    // The references index (RS5f): the published version's references, in this transaction.
    await writeEntryReferences(tx, slug, String(key), 'published', model.fields, data)
    // The personal-data index (RS5g): the published version's personal values, in this transaction.
    await writeEntryPersonalData(tx, ctx.vault, slug, String(key), 'published', model.fields, data)
    // Audited by the `entries.entry.published` event's audit line (events.ts): `collections.<slug>.publish`.
    const published = (await readEntry(tx, model, key))!
    await emitEntryEvent(withDb(ctx, tx), 'published', model, published, versionId, undefined, note)
    return published
  })
  return shown(fieldGuardOf(ctx, model), entry)
}

/** Takes an entry off the public API. Permission: publish. Idempotent (no audit, no rebuild when not published). */
export async function unpublishEntry(ctx: ServiceContext, slug: string, id: string): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'publish')
  return unpublish(ctx, model, id)
}

async function unpublish(ctx: ServiceContext, model: Model, id: string): Promise<Entry> {
  const key = keyOf(model, id)
  if (!model.versions) throw validation({ key: 'entries.errors.cannotUnpublish', params: { items: model.config.labels.plural } }, `${model.config.labels.plural} cannot be unpublished`)

  let changed = false
  const entry = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const row = await lockRow(tx, model, key)
    if (!row) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
    await assertWithinLimit(ctx, tx, model, key, row.createdBy as string | null, 'publish')
    const wasLive = (row.publishedVersionId as string | null) ?? null
    if (wasLive) {
      await tx.update(model.main.table)
        .set({ publishedVersionId: null, publishedAt: null, status: 'draft', updatedBy: accountIdOf(ctx) } as never)
        .where(eq(idColumn(model), key))
      // The references index (RS5f): nothing is published now.
      await deleteReferences(tx, model.slug, String(key), 'published')
      // The personal-data index (RS5g): the published version's personal values go with it.
      await deletePersonalData(tx, model.slug, String(key), 'published')
      changed = true
    }
    const current = (await readEntry(tx, model, key))!
    if (changed) {
      // Audited by the `entries.entry.unpublished` event's audit line (events.ts): `collections.<slug>.unpublish`.
      await emitEntryEvent(withDb(ctx, tx), 'unpublished', model, current, wasLive)
    }
    return current
  })
  return shown(fieldGuardOf(ctx, model), entry)
}

/**
 * Copies an old snapshot into the working copy and a new snapshot (history is never rewritten).
 * Permission: update. Same CONFLICT guard as `saveEntry`. Re-validated (`'draft'`, the current field
 * definitions); missing relation targets → VALIDATION.
 */
export async function restoreEntryVersion(
  ctx: ServiceContext,
  slug: string,
  id: string,
  versionId: string,
  input: { baseVersionId: string | null }
): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'update')
  return restore(ctx, model, id, versionId, input)
}

async function restore(ctx: ServiceContext, model: Model, id: string, versionId: string, input: { baseVersionId: string | null }): Promise<Entry> {
  const key = keyOf(model, id)
  const version = await readVersion(db(ctx), model, key, versionId)
  const stored = async () => (await readEntry(db(ctx), model, key))?.data
  // The fields the actor's role locks keep what they hold now, in every language (decision 0010 point 18); the rest is
  // restored.
  const guard = fieldGuardOf(ctx, model)
  const restored = guard.locked.size ? keptAs(guard, version.data, (await stored()) ?? defaultData(model)) : version.data
  const data = await validateData(ctx, db(ctx), model, restored, 'draft', { entryId: String(key), storedData: stored })
  const when = version.createdAt.slice(0, 16).replace('T', ' ')
  const note = `Restored from ${when}${version.authorName ? ` (${version.authorName})` : ''}`
  return shown(guard, await saveData(ctx, model, key, data, { versionId: input.baseVersionId }, note, 'restore', { restoredFrom: version.id }, guard, version.translations))
}

// ─── for facades ─────────────────────────────────────────────────────────────────────────────────

/**
 * The entry operations without the `collections.<slug>.*` permission check, for the typed facades in this package
 * (layout). A facade checks its own permission first. Everything else is the same as the public functions:
 * validation, conflicts, references, events, rebuilds, and audit entries in the real user's name.
 *
 * Not exported from `@shadestack/core/services` (`exports/core.ts`): routes, MCP and modules only see the checked functions.
 */
export const uncheckedEntries = {
  list: (ctx: ServiceContext, slug: string, query: EntryListOptions) => list(ctx, resolveModel(slug), query),
  create: (ctx: ServiceContext, slug: string, input: z.input<typeof CreateEntryInput>) => create(ctx, resolveModel(slug), input),
  save: (ctx: ServiceContext, slug: string, id: string, input: z.input<typeof SaveEntryInput>) => save(ctx, resolveModel(slug), id, input),
  publish: (ctx: ServiceContext, slug: string, id: string, input: z.input<typeof PublishEntryInput>) => publish(ctx, resolveModel(slug), id, input),
  unpublish: (ctx: ServiceContext, slug: string, id: string) => unpublish(ctx, resolveModel(slug), id),
  remove: (ctx: ServiceContext, slug: string, id: string) => trash(ctx, resolveModel(slug), id),
  restore: (ctx: ServiceContext, slug: string, id: string, versionId: string, input: { baseVersionId: string | null }) =>
    restore(ctx, resolveModel(slug), id, versionId, input)
}

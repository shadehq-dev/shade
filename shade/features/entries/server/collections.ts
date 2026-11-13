import { buildEntrySchema, columnName } from '../shared/index.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { CreateEntryInput, EntryFilter, EntryListQuery, PublishEntryInput, SaveEntryInput, type Entry } from '../shared/entries.ts'
import type { ListQuery, Paginated } from '../../../kernel/common.ts'
import { and, count, eq, type SQL } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../kernel/context.ts'
import { assertUnchangedSince, conflict, INVALID_INPUT, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { normalizeUuid, pageOf } from '../../../kernel/service-helpers.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { loadData, toColumns, writeLists, type Data, type ItemIds, type Row } from './mapping.ts'
import { hasTranslatable } from '../../../fields/index.ts'
import { cleanTranslation, lineCountIssues, loadTranslations, translationSchema, writeTranslations, type Translations } from './translations.ts'
import { column, resolveModel, type Model } from './model.ts'
import { entryAiVersions } from './ai-versions.sql.ts'
import { assertRoom, assertTeamRoom } from '../../limits/server/index.ts'
// What entries count toward the entries limit (decision 0002 point 17).
import './limit-counts.ts'
import { orderSql, whereSql } from './filters.ts'
import { searchCondition } from './search-registry.ts'
import { holdDefaultLanguage, readLanguages } from '../../settings/server/index.ts'
import { altTextIssues } from './alt-text.ts'
import { collectReferences, findReferrers, missingReferenceIssues } from './refs.ts'
import { titleOf } from './title.ts'
import { hasPublishPrechecks, publishCheckIssues, runPublishPrechecks, type Prechecked } from './publish-checks.ts'
import { emitCoreEvent, type CoreEventName, type CoreEvents } from '../../../kernel/events.ts'
import { recordError } from '../../errors/server/index.ts'
import { can, idColumn, keyOf, languageOf, lockRow, readEntries, readEntry, SINGLETON_ID, toEntry, withLanguageMeta, type Key } from './entry-rows.ts'
import { assertReferencesExist, assertSaveChecks, publishedSlugIssues, underData, validateData } from './validate.ts'
import { listVersions, readVersion, readVersionIn } from './versions.ts'
import { populate } from './published.ts'
import './events.ts'
import './hooks.ts'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data.ts'

// The read side lives in versions.ts and published.ts; these are part of this service's front door.
export { compareEntryVersions, getEntryVersion, listEntryVersions } from './versions.ts'
export { getPublicEntry, listPublicEntries, type PublishedEntryListOptions } from './published.ts'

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
 *   snapshot, audit (`collections.<slug>.<verb>`, entry id, version id). After commit: `ctx.hooks.run(...)`,
 *   and `ctx.rebuild.request(...)` when published content changed.
 * - Relation targets, media and linked pages must exist (VALIDATION listing the bad `data.<path>`s); the
 *   database's `restrict` foreign keys are the backstop, never the user-facing error.
 */

/*
 * List queries reach the services already parsed (routes decode `where` from its JSON string; MCP passes
 * objects), so the services re-validate the parsed shape with `where` as an object.
 */
const ParsedEntryListQuery = EntryListQuery.extend({ where: EntryFilter.optional() })
export type EntryListOptions = z.input<typeof ParsedEntryListQuery>

/** JSON with sorted keys: equal data → equal strings. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

/**
 * The latest version of an entry, its row locked `FOR SHARE` in `tx` until that commits: for what keeps a version to
 * publish later (a release item, a schedule, a review request, `versionsAwaitingPublish`). A save locks the row
 * `FOR UPDATE`, so it either commits first (and this reads the version it made) or waits until what keeps the version
 * is committed (and its save checks see it): a save never misses a version about to be kept. Null when the entry has
 * no row or its collection no drafts. No permission check: the caller has made it.
 */
export async function lockLatestVersion(tx: DbOrTx, slug: string, id: string): Promise<string | null> {
  const model = resolveModel(slug)
  if (!model.drafts) return null
  const rows = await tx.select().from(model.main.table).where(eq(idColumn(model), keyOf(model, id))).for('share') as Row[]
  return (rows[0]?.latestVersionId as string | null | undefined) ?? null
}

/** CONFLICT for a unique violation, naming the field when the constraint is known. */
function uniqueConflict(model: Model, error: unknown): never | void {
  for (let e: unknown = error; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    const pg = e as { code?: string, constraint_name?: string }
    if (pg.code !== '23505') continue
    const field = model.fields.find(f => pg.constraint_name === `${columnName(model.slug)}_${columnName(f.name)}_unique`
      || pg.constraint_name === `${columnName(model.slug)}_locales_locale_${columnName(f.name)}_unique`)
    throw conflict(field ? `Another ${model.config.labels.singular.toLowerCase()} already uses this ${field.label.toLowerCase()}` : 'This value must be unique')
  }
}

/** Inserts a snapshot of `data` (+ child tables) with every language's text, and returns its id. */
async function insertSnapshot(tx: DbOrTx, model: Model, key: Key, data: Data, translations: Translations, note: string | null, authorId: string | null): Promise<string> {
  const versions = model.versions!
  const [row] = await tx.insert(versions.table)
    .values({ ...toColumns(model.fields, data), parentId: key, versionNote: note, versionAuthorId: authorId } as never)
    .returning({ id: column(versions.table, 'id') }) as { id: string }[]
  const ids = await writeLists(tx, versions, model.fields, row!.id, data)
  if (Object.keys(translations).length) await writeTranslations(tx, versions, model.fields, row!.id, translations, ids)
  return row!.id
}

/** A real user id for `*_by` columns (the CLI's system actor has no row). */
const userIdOf = (ctx: ServiceContext) => (ctx.actor && normalizeUuid(ctx.actor.id) !== '00000000-0000-0000-0000-000000000000' ? ctx.actor.id : null)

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
  const userId = userIdOf(ctx)
  const columns = toColumns(model.fields, data)
  try {
    if (key === null || (model.singleton && !(await lockRow(tx, model, key)))) {
      const values = { ...columns, createdBy: userId, updatedBy: userId, ...(model.singleton ? { id: SINGLETON_ID } : {}) }
      const [row] = await tx.insert(model.main.table).values(values as never).returning({ id: idColumn(model) }) as { id: Key }[]
      key = row!.id
    } else {
      await tx.update(model.main.table).set({ ...columns, updatedBy: userId } as never).where(eq(idColumn(model), key))
    }
  } catch (error) {
    uniqueConflict(model, error)
    throw error
  }
  const ids: ItemIds = await writeLists(tx, model.main, model.fields, key, data)
  if (translations) await writeTranslations(tx, model.main, model.fields, key, translations, ids)
  if (!model.versions) return { key, versionId: null }
  const current = hasTranslatable(model.fields)
    ? (await loadTranslations(tx, model.main, model.fields, [{ id: key }]))[0]!
    : {}
  const versionId = await insertSnapshot(tx, model, key, data, current, note, userId)
  // What counts as an AI change is decided now, by who writes it, not later by the author's role (decision 0012 point 14).
  if (ctx.actor?.role === 'ai') await tx.insert(entryAiVersions).values({ collection: model.slug, versionId })
  await tx.update(model.main.table).set({ latestVersionId: versionId } as never).where(eq(idColumn(model), key))
  return { key, versionId }
}

/** Default data of a new entry (every field's default). */
const defaultData = (model: Model): Data => buildEntrySchema(model.config, 'draft').parse({}) as Data

/**
 * Tells the parts above (search, moved addresses) after a change committed. A listener that fails is logged, and the
 * others still run: the change went through, so the caller is never answered with an error and never tries again.
 */
async function announce<K extends CoreEventName>(ctx: ServiceContext, name: K, payload: CoreEvents[K]): Promise<void> {
  await emitCoreEvent(ctx, name, payload, async (error) => {
    await recordError(ctx, { source: 'hook', scope: name, error }).catch(() => null)
  })
}

const rebuildReason = (model: Model, verb: string, title: string) => `${verb} ${model.config.labels.singular.toLowerCase()} "${title}"`

// ─── admin API ────────────────────────────────────────────────────────────────────────────────────

/**
 * Lists working copies (admin).
 * - Permission: read. Validated with `EntryListQuery`.
 * - `where`: each `{ path: { op: value } }` becomes a SQL condition on the matching column (`entries/filters.ts`);
 *   unknown paths, JSON columns and type mismatches → VALIDATION. `contains` → ILIKE. `in`/`nin` take arrays.
 * - `status`: `draft` / `published` / `any`. `search` is a full-text search (decision 0005 point 12; the entries' own text filter while the search feature is off).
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
  const found = await searchCondition(ctx.db, model, model, table, parsed.search, { scope: 'working', language: (await readLanguages(ctx.db)).default })
  const conditions: (SQL | undefined)[] = [whereSql(model, table, parsed.where), found.condition]
  if (parsed.status !== 'any') {
    if (!model.drafts) {
      if (parsed.status === 'draft') return { items: [], total: 0, page: parsed.page, perPage: parsed.perPage }
    } else {
      conditions.push(eq(column(table, 'status'), parsed.status))
    }
  }
  const where = and(...conditions)
  // A search without a sort lists the best match first.
  const order = found.order && !parsed.sort ? [found.order] : orderSql(model, table, table, parsed.sort ?? model.config.admin?.defaultSort ?? '-updatedAt', idColumn(model))
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(table).where(where).orderBy(...order).limit(limit).offset(offset) as Promise<Row[]>,
    ctx.db.select({ value: count() }).from(table).where(where)
  ])
  const items = await readEntries(ctx.db, model, rows)
  await populate(ctx, model.fields, items.map(item => item.data), parsed.depth, false)
  return { items, total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/** One working copy with `meta.hasUnpublishedChanges`. Permission: read. NOT_FOUND. */
export async function getEntry(ctx: ServiceContext, slug: string, id: string, options: { depth?: number, locale?: string } = {}): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'read')
  return readOne(ctx, model, id, options)
}

async function readOne(ctx: ServiceContext, model: Model, id: string, options: { depth?: number, locale?: string } = {}): Promise<Entry> {
  const entry = await readEntry(ctx.db, model, keyOf(model, id), await languageOf(ctx.db, options.locale))
  if (!entry) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
  await populate(ctx, model.fields, [entry.data], Math.min(Math.max(options.depth ?? 0, 0), 2), false)
  return withLanguageMeta(entry)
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
  const entry = await readEntry(ctx.db, model, SINGLETON_ID, await languageOf(ctx.db, options.locale))
  if (entry) return withLanguageMeta(entry)
  const now = new Date()
  return toEntry(model, { id: SINGLETON_ID, status: 'draft', createdAt: now, updatedAt: now }, defaultData(model))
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
  return create(ctx, model, input, true)
}

async function create(ctx: ServiceContext, model: Model, input: z.input<typeof CreateEntryInput>, hooks: boolean): Promise<Entry> {
  const slug = model.slug
  const { data: raw, note } = parseInput(CreateEntryInput, input)
  if (model.singleton) throw validation({ key: 'entries.errors.singletonSave', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} is a single entry: save it instead`)
  const data = await validateData(ctx, ctx.db, model, raw, model.drafts ? 'draft' : 'publish', { storedData: async () => undefined })

  const entry = await ctx.db.transaction(async (tx) => {
    // Its text is in the default language: that doesn't change until this entry is stored (or not).
    await holdDefaultLanguage(tx)
    // The instance's limits (decision 0002 point 17): one more entry, and the database for what the team creates.
    await assertRoom(tx, 'entries')
    await assertTeamRoom(tx, ctx.actor)
    await assertSaveChecks(ctx, tx, model, null, data)
    await assertReferencesExist(tx, model, data)
    const { key, versionId } = await writeEntry(tx, ctx, model, null, data, note ?? 'Created')
    await recordAudit(tx, ctx, {
      action: `collections.${slug}.create`,
      targetType: slug,
      targetId: String(key),
      summary: `Created ${model.config.labels.singular.toLowerCase()} "${titleOf(model, data)}"`,
      meta: { versionId }
    })
    return (await readEntry(tx, model, key))!
  })
  await announce(ctx, 'entry.saved', { collection: slug, entry })
  if (hooks) await ctx.hooks.run(ctx, 'onEntrySave', { collection: slug, entry })
  if (!model.drafts && model.config.publicApi) ctx.rebuild.request(rebuildReason(model, 'create', titleOf(model, entry.data)), ctx.actor?.id)
  return entry
}

/**
 * Saves the working copy and a new snapshot.
 * - Permission: update. Locks the main row (FOR UPDATE); CONFLICT when `latest_version_id ≠ baseVersionId`, and
 *   without drafts CONFLICT `common.errors.changedMeanwhile` when `updated_at ≠ baseUpdatedAt` (when given; CP1).
 * - Validates with `buildEntrySchema(collection, 'draft')` (`'publish'` without drafts); unchanged data → returns
 *   the entry without a snapshot (autosave must not flood history).
 * - Singletons: `id` is `"1"`; the row is created on first save.
 * - Hook `onEntrySave` (after commit). The published version is untouched.
 */
export async function saveEntry(ctx: ServiceContext, slug: string, id: string, input: z.input<typeof SaveEntryInput>): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'update')
  return save(ctx, model, id, input, true)
}

async function save(ctx: ServiceContext, model: Model, id: string, input: z.input<typeof SaveEntryInput>, hooks: boolean): Promise<Entry> {
  const key = keyOf(model, id)
  const { data: raw, baseVersionId, baseUpdatedAt, note, locale: requested } = parseInput(SaveEntryInput, input)
  const base = { versionId: baseVersionId, updatedAt: baseUpdatedAt }
  const locale = await languageOf(ctx.db, requested)
  if (locale) return saveLanguage(ctx, model, key, locale, raw, base, note ?? null, hooks)
  const stored = async () => (await readEntry(ctx.db, model, key))?.data
  const data = await validateData(ctx, ctx.db, model, raw, model.drafts ? 'draft' : 'publish', { entryId: String(key), storedData: stored })
  return saveData(ctx, model, key, data, base, note ?? null, 'update', {}, hooks)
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
 * Saves the text of another language (decision 0005): `raw` is that language's translation (translatable fields
 * only). Same guard as a save; the entry's structure and default-language text stay as they are; a new snapshot holds
 * every language. Unchanged → no snapshot.
 */
async function saveLanguage(ctx: ServiceContext, model: Model, key: Key, locale: string, raw: unknown, base: Base, note: string | null, hooks: boolean): Promise<Entry> {
  const parsed = translationSchema(model.fields, 'draft').safeParse(raw)
  if (!parsed.success) throw validation(INVALID_INPUT, 'Invalid input', underData(parsed.error))
  let changed = false
  const entry = await ctx.db.transaction(async (tx) => {
    const row = await lockRow(tx, model, key)
    if (!row) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
    assertBase(model, row, base)
    const [data] = await loadData(tx, model.main, model.fields, [row])
    const [translations] = await loadTranslations(tx, model.main, model.fields, [row])
    const translation = cleanTranslation(model.fields, data!, parsed.data as Data)
    const lineIssues = lineCountIssues(model.fields, data!, translation)
    if (lineIssues.length) throw validation(INVALID_INPUT, 'Invalid input', lineIssues.map(issue => ({ ...issue, path: `data.${issue.path}` })))
    if (stable(translation) !== stable(translations![locale] ?? {})) {
      const next: Translations = Object.fromEntries(Object.entries(translations!).filter(([code]) => code !== locale))
      if (Object.keys(translation).length) next[locale] = translation
      try {
        const { versionId } = await writeEntry(tx, ctx, model, key, data!, note ?? `Translated (${locale})`, next)
        await recordAudit(tx, ctx, {
          action: `collections.${model.slug}.update`,
          targetType: model.slug,
          targetId: String(key),
          summary: `Saved the ${locale} text of ${model.config.labels.singular.toLowerCase()} "${titleOf(model, data!)}"`,
          meta: { versionId, locale }
        })
      } catch (error) {
        uniqueConflict(model, error)
        throw error
      }
      changed = true
    }
    return (await readEntry(tx, model, key, locale))!
  })
  if (changed) await announce(ctx, 'entry.saved', { collection: model.slug, entry: withLanguageMeta(entry) })
  if (changed && hooks) await ctx.hooks.run(ctx, 'onEntrySave', { collection: model.slug, entry: withLanguageMeta(entry) })
  // Without drafts the translation is public at once, as a save is.
  if (changed && !model.drafts && model.config.publicApi) ctx.rebuild.request(rebuildReason(model, 'update', titleOf(model, entry.data)), ctx.actor?.id)
  return withLanguageMeta(entry)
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
  hooks: boolean,
  /** Restores: every language's text of the restored snapshot. */
  translations?: Translations
): Promise<Entry> {
  let changed = false
  const entry = await ctx.db.transaction(async (tx) => {
    const row = await lockRow(tx, model, key)
    if (!row && !model.singleton) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
    assertBase(model, row, base)
    if (row) {
      // Nothing to save when the data, and on a restore every language's text, are as they are now.
      const [current] = await loadData(tx, model.main, model.fields, [row])
      const sameText = !translations || stable((await loadTranslations(tx, model.main, model.fields, [row]))[0] ?? {}) === stable(translations)
      if (stable(current) === stable(data) && sameText) return toEntry(model, row, current!)
    }
    await assertSaveChecks(ctx, tx, model, row ? key : null, data)
    await assertReferencesExist(tx, model, data)
    const { versionId } = await writeEntry(tx, ctx, model, row ? key : model.singleton ? key : null, data, note, translations)
    changed = true
    await recordAudit(tx, ctx, {
      action: `collections.${model.slug}.${verb}`,
      targetType: model.slug,
      targetId: String(key),
      summary: `${verb === 'restore' ? 'Restored an earlier version of' : 'Saved'} ${model.config.labels.singular.toLowerCase()} "${titleOf(model, data)}"`,
      meta: { versionId, ...auditMeta }
    })
    return (await readEntry(tx, model, key))!
  })
  if (changed) {
    await announce(ctx, 'entry.saved', { collection: model.slug, entry })
    if (hooks) await ctx.hooks.run(ctx, 'onEntrySave', { collection: model.slug, entry })
    if (!model.drafts && model.config.publicApi) ctx.rebuild.request(rebuildReason(model, 'update', titleOf(model, entry.data)), ctx.actor?.id)
  }
  return entry
}

/**
 * Publishes a snapshot (default: latest).
 * - Permission: publish. Re-validates the snapshot with `buildEntrySchema(collection, 'publish')` — drafts may be
 *   incomplete, published content may not — including every json field's check (stage `publish`), the existence of
 *   every reference, and the alt-text rule for images.
 * - The collection's plugin prechecks (`publishPrechecks`) run first, outside the transaction, on the version being
 *   published; its publish checks run in the transaction with what they gave. CONFLICT when the entry was saved in
 *   between and no version was named (the latest is then another one than was checked).
 * - Sets `published_version_id`, `published_at`, `status = 'published'`. Requests a rebuild when the collection
 *   has `publicApi`. Hook `onEntryPublish`. Collections without drafts: VALIDATION (they are always live).
 */
export async function publishEntry(ctx: ServiceContext, slug: string, id: string, input: z.input<typeof PublishEntryInput>): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'publish')
  return publish(ctx, model, id, input, true)
}

/**
 * The version a publish puts live (`requested`, else the latest), with its data validated for publishing. `lock`: the
 * entry's row is read `FOR UPDATE`, in the publish's transaction; without, it is read as it is (the prechecks).
 */
async function versionToPublish(ctx: ServiceContext, db: DbOrTx, model: Model, key: Key, requested: string | undefined, lock: boolean): Promise<{ versionId: string, data: Data }> {
  const versions = model.versions!
  const row = lock ? await lockRow(db, model, key) : (await db.select().from(model.main.table).where(eq(idColumn(model), key)) as Row[])[0]
  if (!row) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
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
 * Runs the plugins' prechecks of a publish (`PublishPrecheck`, decision 0013) on the version it would put live, before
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
  const { versionId, data } = await versionToPublish(ctx, ctx.db, model, key, requested, false)
  return runPublishPrechecks(model.slug, { id: String(key), versionId, data }, ctx)
}

/**
 * `publishEntry` with the prechecks a caller ran before a transaction of its own (`precheckPublish`; a release, before
 * its one transaction): core's own publishing routes only, never the SDK.
 */
export async function publishEntryPrechecked(ctx: ServiceContext, slug: string, id: string, input: z.input<typeof PublishEntryInput>, prechecked: Prechecked | null): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'publish')
  return publish(ctx, model, id, input, true, prechecked)
}

/**
 * Publishes as `publishEntry` says. The plugins' prechecks run first, outside the transaction (`given`, else here), so
 * slow work (the website's accessibility check in a worker thread) holds no connection and no row lock; inside it,
 * the version must still be the one they checked: an entry saved meanwhile and published without naming a version
 * refuses with CONFLICT.
 */
async function publish(ctx: ServiceContext, model: Model, id: string, input: z.input<typeof PublishEntryInput>, hooks: boolean, given?: Prechecked | null): Promise<Entry> {
  const slug = model.slug
  const key = keyOf(model, id)
  const { versionId: requested, note } = parseInput(PublishEntryInput, input)
  if (!model.versions) throw validation({ key: 'entries.errors.liveWhenSaved', params: { items: model.config.labels.plural } }, `${model.config.labels.plural} are live as soon as they are saved`)
  const prechecked = given !== undefined ? given : await precheck(ctx, model, id, input)

  let title = ''
  const entry = await ctx.db.transaction(async (tx) => {
    const { versionId, data } = await versionToPublish(ctx, tx, model, key, requested, true)
    if (prechecked && prechecked.versionId !== versionId) {
      throw conflict({ key: 'entries.errors.savedWhileChecked' }, 'This was saved again while it was being checked: publish it again')
    }
    const refs = collectReferences(model.fields, data)
    const issues = [
      ...await missingReferenceIssues(tx, refs),
      ...await altTextIssues(tx, refs),
      ...await publishedSlugIssues(tx, model, key, versionId, data),
      ...await publishCheckIssues(tx, slug, { id: String(key), data }, ctx, prechecked ?? undefined)
    ]
    if (issues.length) throw validation({ key: 'entries.errors.cannotPublishYet' }, 'This version cannot be published yet', issues)

    await tx.update(model.main.table)
      .set({ publishedVersionId: versionId, publishedAt: new Date(), status: 'published', updatedBy: userIdOf(ctx) } as never)
      .where(eq(idColumn(model), key))
    title = titleOf(model, data)
    await recordAudit(tx, ctx, {
      action: `collections.${slug}.publish`,
      targetType: slug,
      targetId: String(key),
      summary: `Published ${model.config.labels.singular.toLowerCase()} "${title}"${note ? `: ${note}` : ''}`,
      meta: { versionId, ...(note ? { note } : {}) }
    })
    return (await readEntry(tx, model, key))!
  })
  if (model.config.publicApi) ctx.rebuild.request(rebuildReason(model, 'publish', title), ctx.actor?.id)
  // Publishing and redirects follow (an item page whose slug changed redirects from its old address, decision 0013).
  await announce(ctx, 'entry.published', { collection: slug, entry })
  if (hooks) await ctx.hooks.run(ctx, 'onEntryPublish', { collection: slug, entry })
  return entry
}

/** Takes an entry off the public API. Permission: publish. Idempotent (no audit, no rebuild when not published). */
export async function unpublishEntry(ctx: ServiceContext, slug: string, id: string): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'publish')
  return unpublish(ctx, model, id, true)
}

async function unpublish(ctx: ServiceContext, model: Model, id: string, hooks: boolean): Promise<Entry> {
  const slug = model.slug
  const key = keyOf(model, id)
  if (!model.versions) throw validation({ key: 'entries.errors.cannotUnpublish', params: { items: model.config.labels.plural } }, `${model.config.labels.plural} cannot be unpublished`)

  let changed = false
  const entry = await ctx.db.transaction(async (tx) => {
    const row = await lockRow(tx, model, key)
    if (!row) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
    if (row.publishedVersionId) {
      await tx.update(model.main.table)
        .set({ publishedVersionId: null, publishedAt: null, status: 'draft', updatedBy: userIdOf(ctx) } as never)
        .where(eq(idColumn(model), key))
      changed = true
    }
    const current = (await readEntry(tx, model, key))!
    if (changed) {
      await recordAudit(tx, ctx, {
        action: `collections.${slug}.unpublish`,
        targetType: slug,
        targetId: String(key),
        summary: `Unpublished ${model.config.labels.singular.toLowerCase()} "${titleOf(model, current.data)}"`
      })
    }
    return current
  })
  if (changed) {
    if (model.config.publicApi) ctx.rebuild.request(rebuildReason(model, 'unpublish', titleOf(model, entry.data)), ctx.actor?.id)
    await announce(ctx, 'entry.unpublished', { collection: slug, entry })
    if (hooks) await ctx.hooks.run(ctx, 'onEntryUnpublish', { collection: slug, entry })
  }
  return entry
}

/**
 * Deletes an entry with its children and versions (cascade).
 * - Permission: delete. CONFLICT when other entries reference it (relations, page links, links inside a
 *   trees — in working copies or published versions), listing them.
 * - Singletons cannot be deleted (VALIDATION). Asks for a rebuild if it was published (or is live without drafts).
 */
export async function deleteEntry(ctx: ServiceContext, slug: string, id: string): Promise<void> {
  const model = resolveModel(slug)
  can(ctx, model, 'delete')
  return remove(ctx, model, id, true)
}

async function remove(ctx: ServiceContext, model: Model, id: string, hooks: boolean): Promise<void> {
  const slug = model.slug
  if (model.singleton) throw validation({ key: 'entries.errors.cannotDelete', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} cannot be deleted`)
  const key = keyOf(model, id)

  let wasLive = false
  let title = ''
  let last: Data = {}
  await ctx.db.transaction(async (tx) => {
    const row = await lockRow(tx, model, key)
    if (!row) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
    const referrers = await findReferrers(tx, slug, String(key))
    if (referrers.length) {
      throw conflict({ key: 'entries.errors.stillUsed', params: { item: model.config.labels.singular.toLowerCase(), referrers: referrers.join(', ') } }, `This ${model.config.labels.singular.toLowerCase()} is still used by ${referrers.join(', ')}. Remove those references first.`)
    }
    const [data] = await loadData(tx, model.main, model.fields, [row])
    last = data!
    title = titleOf(model, data!)
    wasLive = model.drafts ? !!row.publishedVersionId : true
    await tx.delete(model.main.table).where(eq(idColumn(model), key))
    await recordAudit(tx, ctx, {
      action: `collections.${slug}.delete`,
      targetType: slug,
      targetId: String(key),
      summary: `Deleted ${model.config.labels.singular.toLowerCase()} "${title}"`,
      meta: { title }
    })
  })
  if (wasLive && model.config.publicApi) ctx.rebuild.request(rebuildReason(model, 'delete', title), ctx.actor?.id)
  await announce(ctx, 'entry.deleted', { collection: slug, id: String(key), data: last })
  if (hooks) await ctx.hooks.run(ctx, 'onEntryDelete', { collection: slug, id: String(key) })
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
  return restore(ctx, model, id, versionId, input, true)
}

async function restore(ctx: ServiceContext, model: Model, id: string, versionId: string, input: { baseVersionId: string | null }, hooks: boolean): Promise<Entry> {
  const key = keyOf(model, id)
  const version = await readVersion(ctx.db, model, key, versionId)
  const stored = async () => (await readEntry(ctx.db, model, key))?.data
  const data = await validateData(ctx, ctx.db, model, version.data, 'draft', { entryId: String(key), storedData: stored })
  const when = version.createdAt.slice(0, 16).replace('T', ' ')
  const note = `Restored from ${when}${version.authorName ? ` (${version.authorName})` : ''}`
  return saveData(ctx, model, key, data, { versionId: input.baseVersionId }, note, 'restore', { restoredFrom: version.id }, hooks, version.translations)
}

// ─── for facades ─────────────────────────────────────────────────────────────────────────────────

/**
 * The entry operations without the `collections.<slug>.*` permission check and without entry hooks, for the
 * typed facades in this package (layout). A facade checks its own permission first and runs
 * the hooks itself, with the caller's context. Everything else is the same as the public functions:
 * validation, conflicts, references, rebuilds, and audit entries in the real user's name.
 *
 * Not exported from `@shadestack/core/services` (`exports/core.ts`): routes, MCP and modules only see the checked functions.
 */
export const uncheckedEntries = {
  list: (ctx: ServiceContext, slug: string, query: EntryListOptions) => list(ctx, resolveModel(slug), query),
  get: (ctx: ServiceContext, slug: string, id: string, options?: { depth?: number, locale?: string }) => readOne(ctx, resolveModel(slug), id, options),
  getSingleton: (ctx: ServiceContext, slug: string, options?: { locale?: string }) => readSingleton(ctx, resolveModel(slug), options),
  create: (ctx: ServiceContext, slug: string, input: z.input<typeof CreateEntryInput>) => create(ctx, resolveModel(slug), input, false),
  save: (ctx: ServiceContext, slug: string, id: string, input: z.input<typeof SaveEntryInput>) => save(ctx, resolveModel(slug), id, input, false),
  publish: (ctx: ServiceContext, slug: string, id: string, input: z.input<typeof PublishEntryInput>) => publish(ctx, resolveModel(slug), id, input, false),
  unpublish: (ctx: ServiceContext, slug: string, id: string) => unpublish(ctx, resolveModel(slug), id, false),
  remove: (ctx: ServiceContext, slug: string, id: string) => remove(ctx, resolveModel(slug), id, false),
  listVersions: (ctx: ServiceContext, slug: string, id: string, query: z.input<typeof ListQuery>) => listVersions(ctx, resolveModel(slug), id, query),
  getVersion: (ctx: ServiceContext, slug: string, id: string, versionId: string) => {
    const model = resolveModel(slug)
    return readVersion(ctx.db, model, keyOf(model, id), versionId)
  },
  /** A version with its text in `locale`, as `getEntryVersion` returns it (without the translations). */
  /** A version as stored, its translations by language, read with `db` alone (for checks without an actor). */
  readVersion: (db: DbOrTx, slug: string, id: string, versionId: string) => {
    const model = resolveModel(slug)
    return readVersion(db, model, keyOf(model, id), versionId)
  },
  getVersionIn: (ctx: ServiceContext, slug: string, id: string, versionId: string, locale: string | undefined) =>
    readVersionIn(ctx.db, resolveModel(slug), id, versionId, locale),
  restore: (ctx: ServiceContext, slug: string, id: string, versionId: string, input: { baseVersionId: string | null }) =>
    restore(ctx, resolveModel(slug), id, versionId, input, false)
}

import { createExpressionChecker, editProblems, SCHEMA_VERSION, validateTree, walkNodes, type EditorRole, type NodeTree, type ValidateTreeOptions } from '@shadestack/tree'
import { buildEntrySchema, columnName, propertyName } from '../shared'
import type { DbOrTx } from '../../../kernel/db'
import { CreateEntryInput, EntryFilter, EntryListQuery, PublishedEntryListQuery, PublishEntryInput, SaveEntryInput, type Entry, type EntryVersion, type EntryVersionSummary, type PublishedEntry } from '../shared/entries'
import type { FieldDescriptor } from '../../../fields'
import type { PublishedMedia } from '../../media/shared'
import type { Action } from '../../../kernel/actions'
import { ListQuery, type Paginated, type ValidationIssue } from '../../../kernel/common'
import { and, asc, count, desc, eq, getTableColumns, inArray, ne, type SQL } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../kernel/context'
import { conflict, fromZodError, INVALID_INPUT, notFound, parseInput, validation } from '../../../kernel/errors'
import { assertCan, can as checkCan } from '../../../kernel/permissions'
import { normalizeUuid, pageOf, toIso, toIsoOrNull } from '../../../kernel/service-helpers'
import { recordAudit } from '../../audit/server'
import { loadData, toColumns, writeLists, type Data, type ItemIds, type Row } from './mapping'
import { hasTranslatable } from '../../../fields'
import { applyTranslation, cleanTranslation, lineCountIssues, loadTranslations, translationSchema, writeTranslations, type Translations } from './translations'
import { readLanguages, publicLanguage } from '../../settings/server'
import { column, resolveModel, type Model, type Side } from './model'
import { orderSql, searchSql, whereSql } from './filters'
import { altTextIssues } from './alt-text'
import { collectReferences, findEntryLinks, findReferrers, missingReferenceIssues } from './refs'
import { titleOf } from './title'
import { hasPublishPrechecks, publishCheckIssues, runPublishPrechecks, type Prechecked } from './publish-checks'
import { saveCheckIssues } from './save-checks'
import { emitCoreEvent } from '../../../kernel/events'
import { findVisitorRoute } from '../../../kernel/plugins/loader'
import { treeComponentsOf, treeEmbedsActionOf, treeInteractionsOf, treeRolesOf } from './tree-components'
import { getPublicMedia } from '../../media/server'
import { entryLinks, treeDataChecks, treeForms } from './outside'
import './events'
import './hooks'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data'
import { teamMembers } from '../../team/server'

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

type Verb = 'read' | 'create' | 'update' | 'publish' | 'delete'

/*
 * List queries reach the services already parsed (routes decode `where` from its JSON string; MCP passes
 * objects), so the services re-validate the parsed shape with `where` as an object.
 */
const ParsedEntryListQuery = EntryListQuery.extend({ where: EntryFilter.optional() })
const ParsedPublishedEntryListQuery = PublishedEntryListQuery.extend({ where: EntryFilter.optional() })
export type EntryListOptions = z.input<typeof ParsedEntryListQuery>
export type PublishedEntryListOptions = z.input<typeof ParsedPublishedEntryListQuery>
type Key = string | number

const can = (ctx: ServiceContext, model: Model, verb: Verb) =>
  assertCan(ctx.actor, `collections.${model.slug}.${verb}` as Action)

const SINGLETON_ID = 1

/** The main-table key for a route id: `"1"` for singletons, a uuid otherwise. NOT_FOUND for anything else. */
function keyOf(model: Model, id: string): Key {
  if (model.singleton) {
    if (id !== String(SINGLETON_ID)) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
    return SINGLETON_ID
  }
  const uuid = normalizeUuid(id)
  if (!uuid) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
  return uuid
}

const idColumn = (model: Model) => column(model.main.table, 'id')

/** JSON with sorted keys: equal data → equal strings. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

function toEntry(model: Model, row: Row, data: Data): Entry {
  const latest = model.drafts ? (row.latestVersionId as string | null) ?? null : null
  const published = model.drafts ? (row.publishedVersionId as string | null) ?? null : null
  return {
    id: String(row.id),
    collection: model.slug,
    data,
    meta: {
      status: model.drafts ? row.status as 'draft' | 'published' : 'published',
      latestVersionId: latest,
      publishedVersionId: published,
      publishedAt: model.drafts ? toIsoOrNull(row.publishedAt as Date | null) : toIso(row.updatedAt as Date),
      hasUnpublishedChanges: latest !== null && latest !== published,
      createdAt: toIso(row.createdAt as Date),
      updatedAt: toIso(row.updatedAt as Date),
      createdBy: (row.createdBy as string | null) ?? null,
      updatedBy: (row.updatedBy as string | null) ?? null
    }
  }
}

async function readEntries(db: DbOrTx, model: Model, rows: Row[]): Promise<Entry[]> {
  const data = await loadData(db, model.main, model.fields, rows)
  return rows.map((row, index) => toEntry(model, row, data[index]!))
}

async function readEntry(db: DbOrTx, model: Model, key: Key, locale?: string): Promise<Entry | null> {
  const rows = await db.select().from(model.main.table).where(eq(idColumn(model), key)) as Row[]
  if (!rows[0]) return null
  const entry = (await readEntries(db, model, rows))[0]!
  if (!locale) return entry
  const [translations] = await loadTranslations(db, model.main, model.fields, rows)
  return inLanguage(model, entry, locale, translations!)
}

/** `entry` in `locale`: its translation laid over the default language, with what fell back. */
function inLanguage<T extends { data: Data }>(model: Model, entry: T, locale: string, translations: Translations): T & { locale: string, missing: string[] } {
  const merged = applyTranslation(model.fields, entry.data, translations[locale])
  return { ...entry, data: merged.data, locale, missing: merged.missing }
}

/**
 * The language to read in: `undefined` for the default language (or a request without one); VALIDATION for a code
 * that is not one of the site's languages.
 */
async function languageOf(db: DbOrTx, locale: string | undefined): Promise<string | undefined> {
  if (!locale) return undefined
  const languages = await readLanguages(db)
  if (locale === languages.default) return undefined
  if (!languages.others.some(other => other.code === locale)) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'locale', message: `"${locale}" is not one of the site's languages` }])
  return locale
}

/** Entry with `meta.locale` / `meta.missing` when read in another language. */
function withLanguageMeta(entry: Entry & { locale?: string, missing?: string[] }): Entry {
  const { locale, missing, ...rest } = entry
  return locale ? { ...rest, meta: { ...rest.meta, locale, missing } } : rest
}

async function lockRow(tx: DbOrTx, model: Model, key: Key): Promise<Row | undefined> {
  const rows = await tx.select().from(model.main.table).where(eq(idColumn(model), key)).for('update') as Row[]
  return rows[0]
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

/** A Zod error's issues with their paths under `data.`, as they appear in the request body; keys carried (decision 0029). */
const underData = (error: z.ZodError): ValidationIssue[] =>
  (fromZodError(error).issues ?? []).map(issue => ({ ...issue, path: issue.path ? `data.${issue.path}` : 'data' }))

/** An issue's key and values (decision 0029), when it has them: kept when the issue moves under another path. */
const keyedIssue = (issue: object): Pick<ValidationIssue, 'key' | 'params'> => {
  const { key, params } = issue as Pick<ValidationIssue, 'key' | 'params'>
  return { ...(typeof key === 'string' ? { key } : {}), ...(params ? { params } : {}) }
}

/**
 * Which raw HTML embeds a save's tree fields may hold (editor plan rule 1: a separate permission): `'any'`, only the
 * ones `kept` as they are stored (by node id, with the same HTML), or none (undefined: the collection's owner names no
 * action for embeds, `treeEmbeds`).
 */
type EmbedRule = 'any' | { kept: ReadonlyMap<string, string> } | undefined

/**
 * What a save may change in the entry's tree fields: which embeds they may hold (`embeds`), and, for a builder or a
 * content editor (editor plan C6, decision 0022: the collection's owner names a designer's and a builder's actions,
 * `treeRoles`), their `role` with the entry as it is stored, to compare each tree with. Undefined fields: no limit.
 */
interface TreeRights {
  embeds?: EmbedRule
  role?: Exclude<EditorRole, 'design'>
  stored?: unknown
  /** The entry's id, whose interactions its trees may play (C7); absent or null: a new entry, which has none. */
  entryId?: string | null
}

/**
 * The tree rights of `ctx`'s actor saving in `model`: any embed with the collection's embed action, else only the
 * embeds of what is stored now, unchanged; and their editor role, with what is stored (`stored`, read only when needed).
 */
async function treeRights(ctx: ServiceContext, model: Model, stored: () => Promise<unknown>): Promise<TreeRights> {
  const embedAction = treeEmbedsActionOf(model.slug)
  const roles = treeRolesOf(model.slug)
  const role: EditorRole | undefined = !roles || checkCan(ctx.actor, roles.design as Action) ? undefined : checkCan(ctx.actor, roles.build as Action) ? 'build' : 'content'
  const mayEmbed = !embedAction || checkCan(ctx.actor, embedAction as Action)
  const data = role || !mayEmbed ? await stored() : undefined
  return {
    ...(embedAction ? { embeds: mayEmbed ? 'any' as const : { kept: embedsIn(data) } } : {}),
    ...(role ? { role, stored: data ?? null } : {})
  }
}

/** The embeds anywhere in stored entry data, by node id: their HTML. */
function embedsIn(value: unknown): Map<string, string> {
  const found = new Map<string, string>()
  const stack: unknown[] = [value]
  while (stack.length) {
    const next = stack.pop()
    if (!next || typeof next !== 'object') continue
    if (Array.isArray(next)) {
      stack.push(...next)
      continue
    }
    const node = next as Record<string, unknown>
    if (node.type === 'embed' && typeof node.id === 'string' && typeof node.html === 'string') found.set(node.id, node.html)
    stack.push(...Object.values(node))
  }
  return found
}

/**
 * Validates entry data: the collection's Zod schema in `mode`, then every tree field with `validateTree` (decision
 * 0014): the tree it gives back replaces the input. Tree fields hold the embeds `embeds` lets them. Throws VALIDATION
 * with every issue.
 */
async function validateData(db: DbOrTx, model: Model, data: unknown, mode: 'draft' | 'publish', rights: TreeRights = {}): Promise<Data> {
  const { embeds } = rights
  const parsed = buildEntrySchema(model.config, mode).safeParse(data)
  if (!parsed.success) throw validation(INVALID_INPUT, 'Invalid input', underData(parsed.error))
  const value = parsed.data as Data
  // An item template (decision 0013) binds its content to the items of the collection it is the template for.
  const templateFor = model.config.templates ? value[model.config.templates.collection] : undefined
  const rootSource = typeof templateFor === 'string' && templateFor ? `collection:${templateFor}` : undefined
  const languages = holdsTree(model.fields) ? await readLanguages(db) : undefined
  // A tree's bindings read the entry's own fields (an item template's item instead, decision 0013), the site, the data
  // sources' items and, in a server island, the visitor; a client island's route calls name visitor routes of plugins
  // that are on (editor plan C4); its component instances name components of the collection owner's library (C5);
  // its forms are sent to published forms of the form builder (C5c).
  const components = languages ? await treeComponentsOf(db, model.slug) : undefined
  const forms = languages ? await treeForms()(db, value) : undefined
  // Its islands play the entry's own interactions (C7).
  const interactions = languages ? await treeInteractionsOf(db, model.slug, rights.entryId ?? null) : undefined
  const trees: TreeChecks = languages
    ? {
        languages: { default: languages.default, others: languages.others.map(other => other.code) },
        expressions: createExpressionChecker(treeDataChecks().treeTypes(model.fields, rootSource)),
        visitorRoutes: findVisitorRoute,
        ...(forms ? { forms } : {}),
        ...(components ? { components } : {}),
        ...(interactions ? { interactions } : {}),
        ...(embeds ? { embeds: true, ...(embeds === 'any' ? {} : { kept: embeds.kept }) } : {}),
        ...(rights.role ? { role: rights.role, stored: rights.stored } : {})
      }
    : {}
  const issues = validateTrees(model.fields, value, 'data', trees)
  if (issues.length) throw validation({ key: 'entries.errors.invalidContent' }, 'Invalid content', issues)
  return value
}

/**
 * How an entry's tree fields are checked: the site's languages, the checker of its bindings, the routes it may call, its
 * components, whether it may hold embeds, and, for someone who may not add or change them, the ones it may keep; for a
 * builder or a content editor, their `role` and the stored value of the same fields (`stored`).
 */
type TreeChecks = Pick<ValidateTreeOptions, 'languages' | 'expressions' | 'visitorRoutes' | 'forms' | 'components' | 'interactions' | 'embeds'> & {
  kept?: ReadonlyMap<string, string>
  role?: Exclude<EditorRole, 'design'>
  stored?: unknown
}

/** The stored value of field `name` of `stored` (entry data, a group's or a repeater item's), or undefined. */
const storedField = (stored: unknown, name: string): unknown => (stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>)[name] : undefined)

/** A stored tree field's tree, or an empty one (a new entry, a field that was empty). */
const storedTree = (value: unknown): NodeTree => (value && typeof value === 'object' && Array.isArray((value as NodeTree).nodes) ? value as NodeTree : { version: SCHEMA_VERSION, nodes: [] })

/**
 * The entry's tree fields, in groups and repeaters too: `validateTree` with `trees`' lookups, and their Each nodes'
 * data sources; the roles and locks (C6) and the embeds kept against what is stored.
 */
function validateTrees(fields: readonly FieldDescriptor[], data: Data, base: string, trees: TreeChecks = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  for (const field of fields) {
    const value = data[field.name]
    const at = `${base}.${field.name}`
    if (field.kind === 'tree') {
      // Elements, text in the site's languages, logic, components, embeds and bindings to what `treeTypes` gives
      // (decision 0014, editor plan C3–C5); what the collection's owner gives no lookup for is refused.
      const { kept, role, stored, ...options } = trees
      const result = validateTree(value, options)
      if (result.ok) {
        data[field.name] = result.tree
        issues.push(...treeDataChecks().eachIssues(result.tree, at))
        if (kept) {
          walkNodes(result.tree, (node) => {
            if (node.type === 'embed' && kept.get(node.id) !== node.html) issues.push({ path: at, message: 'Only someone who may embed HTML adds or changes an embed', key: 'entries.errors.embedRight' })
          })
        }
        // A builder or a content editor changes only what their role may, and nothing a lock keeps (C6).
        if (role) issues.push(...editProblems(storedTree(storedField(stored, field.name)), result.tree, role).map(problem => ({ path: at, message: problem.message, ...keyedIssue(problem) })))
      } else issues.push(...result.issues.map(issue => ({ path: issue.path ? `${at}.${issue.path}` : at, message: issue.message, ...keyedIssue(issue) })))
    } else if (field.kind === 'group' && value) {
      issues.push(...validateTrees(field.fields, value as Data, at, { ...trees, stored: storedField(trees.stored, field.name) }))
    } else if (field.kind === 'repeater' && Array.isArray(value)) {
      const items = storedField(trees.stored, field.name)
      value.forEach((item, index) => issues.push(...validateTrees(field.fields, item as Data, `${at}.${index}`, { ...trees, stored: Array.isArray(items) ? items[index] : undefined })))
    }
  }
  return issues
}

/** Whether `fields` (or the members of their groups and repeaters) hold a tree field, whose text needs the site's languages. */
function holdsTree(fields: readonly FieldDescriptor[]): boolean {
  return fields.some(field => field.kind === 'tree' || ((field.kind === 'group' || field.kind === 'repeater') && holdsTree(field.fields)))
}

async function assertReferencesExist(db: DbOrTx, model: Model, data: Data): Promise<void> {
  const issues = await missingReferenceIssues(db, collectReferences(model.fields, data))
  if (issues.length) throw validation({ key: 'entries.errors.referencesGone' }, 'Some referenced items no longer exist', issues)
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
  await tx.update(model.main.table).set({ latestVersionId: versionId } as never).where(eq(idColumn(model), key))
  return { key, versionId }
}

/** Default data of a new entry (every field's default). */
const defaultData = (model: Model): Data => buildEntrySchema(model.config, 'draft').parse({}) as Data

const rebuildReason = (model: Model, verb: string, title: string) => `${verb} ${model.config.labels.singular.toLowerCase()} "${title}"`

// ─── populate (depth) ─────────────────────────────────────────────────────────────────────────────

interface Slot { holder: Data, key: string, to: string, many: boolean }

function relationSlots(fields: readonly FieldDescriptor[], data: Data, out: Slot[] = []): Slot[] {
  for (const field of fields) {
    const value = data[field.name]
    if (value === null || value === undefined) continue
    if (field.kind === 'relation') out.push({ holder: data, key: field.name, to: field.to, many: !!field.many })
    else if (field.kind === 'group') relationSlots(field.fields, value as Data, out)
    else if (field.kind === 'repeater') for (const item of value as Data[]) relationSlots(field.fields, item, out)
  }
  return out
}

/**
 * Replaces relation ids in `datas` with `{ id, collection, data }` of the related entries, `depth` levels deep.
 * One query per target collection and level. `published`: published snapshots only (unpublished targets
 * become null / are left out of lists); otherwise working copies.
 * Each target is checked on its own: a collection the actor may not read (role, custom role, a data token's grants),
 * or for `published` one without `publicApi`, keeps its plain ids. Published targets get only their `publicApi.fields`.
 */
async function populate(ctx: ServiceContext, fields: readonly FieldDescriptor[], datas: Data[], depth: number, published: boolean): Promise<void> {
  if (depth <= 0) return
  const db = ctx.db
  const slots = datas.flatMap(data => relationSlots(fields, data))
  for (const to of [...new Set(slots.map(slot => slot.to))]) {
    const target = resolveModel(to)
    if (!mayPopulate(ctx, target, published)) continue
    const mine = slots.filter(slot => slot.to === to)
    const ids = [...new Set(mine.flatMap(slot => (slot.many ? slot.holder[slot.key] as string[] : [slot.holder[slot.key] as string])))]
    const loaded = published
      ? await readPublished(db, target, inArray(idColumn(target), ids))
      : (await readEntries(db, target, await db.select().from(target.main.table).where(inArray(idColumn(target), ids)) as Row[]))
          .map(entry => ({ id: entry.id, data: entry.data }))
    const allowed = published && target.config.publicApi && target.config.publicApi.fields ? new Set<string>(target.config.publicApi.fields) : null
    if (allowed) for (const item of loaded) item.data = Object.fromEntries(Object.entries(item.data).filter(([key]) => allowed.has(key)))
    await populate(ctx, target.fields, loaded.map(item => item.data), depth - 1, published)
    const byId = new Map(loaded.map(item => [item.id, { id: item.id, collection: to, data: item.data }]))
    for (const slot of mine) {
      slot.holder[slot.key] = slot.many
        ? (slot.holder[slot.key] as string[]).map(id => byId.get(id)).filter(Boolean)
        : byId.get(slot.holder[slot.key] as string) ?? null
    }
  }
}

/** Whether `populate` may load entries of `target` for this actor. */
function mayPopulate(ctx: ServiceContext, target: Model, published: boolean): boolean {
  if (published && !target.config.publicApi) return false
  return checkCan(ctx.actor, `collections.${target.slug}.read` as Action)
}

// ─── admin API ────────────────────────────────────────────────────────────────────────────────────

/**
 * Lists working copies (admin).
 * - Permission: read. Validated with `EntryListQuery`.
 * - `where`: each `{ path: { op: value } }` becomes a SQL condition on the matching column (`entries/filters.ts`);
 *   unknown paths, JSON columns and type mismatches → VALIDATION. `contains` → ILIKE. `in`/`nin` take arrays.
 * - `status`: `draft` / `published` / `any`. `search` matches the title field (ILIKE).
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
  const conditions: (SQL | undefined)[] = [whereSql(model, table, parsed.where), searchSql(model, table, parsed.search)]
  if (parsed.status !== 'any') {
    if (!model.drafts) {
      if (parsed.status === 'draft') return { items: [], total: 0, page: parsed.page, perPage: parsed.perPage }
    } else {
      conditions.push(eq(column(table, 'status'), parsed.status))
    }
  }
  const where = and(...conditions)
  const order = orderSql(model, table, table, parsed.sort ?? model.config.admin?.defaultSort ?? '-updatedAt', idColumn(model))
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
  const data = await validateData(ctx.db, model, raw, model.drafts ? 'draft' : 'publish', await treeRights(ctx, model, async () => null))

  const entry = await ctx.db.transaction(async (tx) => {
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
  await emitCoreEvent(ctx, 'entry.saved', { collection: slug, entry })
  if (hooks) await ctx.hooks.run(ctx, 'onEntrySave', { collection: slug, entry })
  if (!model.drafts && model.config.publicApi) ctx.rebuild.request(rebuildReason(model, 'create', titleOf(model, entry.data)), ctx.actor?.id)
  return entry
}

/** The collection owner's save checks (`save-checks.ts`): VALIDATION with their issues under `data.`. */
async function assertSaveChecks(ctx: ServiceContext, tx: DbOrTx, model: Model, key: Key | null, data: Data): Promise<void> {
  const issues = await saveCheckIssues(tx, model.slug, { id: key === null ? null : String(key), data }, ctx)
  if (issues.length) throw validation(INVALID_INPUT, 'Invalid input', issues.map(issue => ({ ...issue, path: issue.path ? `data.${issue.path}` : 'data' })))
}

/**
 * Saves the working copy and a new snapshot.
 * - Permission: update. Locks the main row (FOR UPDATE); CONFLICT when `latest_version_id ≠ baseVersionId`.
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
  const { data: raw, baseVersionId, note, locale: requested } = parseInput(SaveEntryInput, input)
  const locale = await languageOf(ctx.db, requested)
  if (locale) return saveLanguage(ctx, model, key, locale, raw, baseVersionId, note ?? null, hooks)
  const data = await validateData(ctx.db, model, raw, model.drafts ? 'draft' : 'publish', { ...await treeRights(ctx, model, async () => (await readEntry(ctx.db, model, key))?.data), entryId: String(key) })
  return saveData(ctx, model, key, data, baseVersionId, note ?? null, 'update', {}, hooks)
}

/**
 * Saves the text of another language (decision 0005): `raw` is that language's translation (translatable fields
 * only). Same guard as a save; the entry's structure and default-language text stay as they are; a new snapshot holds
 * every language. Unchanged → no snapshot.
 */
async function saveLanguage(ctx: ServiceContext, model: Model, key: Key, locale: string, raw: unknown, baseVersionId: string | null, note: string | null, hooks: boolean): Promise<Entry> {
  const parsed = translationSchema(model.fields, 'draft').safeParse(raw)
  if (!parsed.success) throw validation(INVALID_INPUT, 'Invalid input', underData(parsed.error))
  let changed = false
  const entry = await ctx.db.transaction(async (tx) => {
    const row = await lockRow(tx, model, key)
    if (!row) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
    const latest = (row.latestVersionId as string | null | undefined) ?? null
    if (model.drafts && latest !== (baseVersionId?.toLowerCase() ?? null)) {
      throw conflict({ key: 'entries.errors.changedElsewhere', params: { item: model.config.labels.singular.toLowerCase() } }, `This ${model.config.labels.singular.toLowerCase()} was changed by someone else. Reload to see their changes.`)
    }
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
  if (changed) await emitCoreEvent(ctx, 'entry.saved', { collection: model.slug, entry: withLanguageMeta(entry) })
  if (changed && hooks) await ctx.hooks.run(ctx, 'onEntrySave', { collection: model.slug, entry: withLanguageMeta(entry) })
  return withLanguageMeta(entry)
}

/** Shared by `saveEntry` and `restoreEntryVersion`: guard, compare, write, audit, hook. */
async function saveData(
  ctx: ServiceContext,
  model: Model,
  key: Key,
  data: Data,
  baseVersionId: string | null,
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
    const latest = (row?.latestVersionId as string | null | undefined) ?? null
    if (model.drafts && latest !== (baseVersionId?.toLowerCase() ?? null)) {
      throw conflict({ key: 'entries.errors.changedElsewhere', params: { item: model.config.labels.singular.toLowerCase() } }, `This ${model.config.labels.singular.toLowerCase()} was changed by someone else. Reload to see their changes.`)
    }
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
    await emitCoreEvent(ctx, 'entry.saved', { collection: model.slug, entry })
    if (hooks) await ctx.hooks.run(ctx, 'onEntrySave', { collection: model.slug, entry })
    if (!model.drafts && model.config.publicApi) ctx.rebuild.request(rebuildReason(model, 'update', titleOf(model, entry.data)), ctx.actor?.id)
  }
  return entry
}

/**
 * Publishes a snapshot (default: latest).
 * - Permission: publish. Re-validates the snapshot with `buildEntrySchema(collection, 'publish')` — drafts may be
 *   incomplete, published content may not — including `validateTree` for tree fields, the existence of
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
 * The slug must be free among what is live, not only among the latest versions: a page renamed in a draft keeps its old
 * slug live until it is published, and another page publishing that slug would give two pages one address.
 */
async function publishedSlugIssues(tx: DbOrTx, model: Model, key: Key, data: Record<string, unknown>): Promise<ValidationIssue[]> {
  const field = model.config.slugField
  const value = field ? data[field] : undefined
  if (!field || !model.versions || typeof value !== 'string' || !value) return []
  const main = model.main.table
  const versions = model.versions.table
  const [other] = await tx.select({ id: idColumn(model) }).from(main)
    .innerJoin(versions, eq(column(main, 'published_version_id'), column(versions, 'id')))
    .where(and(eq(column(versions, columnName(field)), value), ne(idColumn(model), key)))
    .limit(1)
  return other ? [{ path: `data.${field}`, message: `Another published ${model.config.labels.singular.toLowerCase()} has the address "${value}": change one of the two first` }] : []
}

/**
 * The version a publish puts live (`requested`, else the latest), with its data validated for publishing. `lock`: the
 * entry's row is read `FOR UPDATE`, in the publish's transaction; without, it is read as it is (the prechecks).
 */
async function versionToPublish(db: DbOrTx, model: Model, key: Key, requested: string | undefined, lock: boolean): Promise<{ versionId: string, data: Data }> {
  const versions = model.versions!
  const row = lock ? await lockRow(db, model, key) : (await db.select().from(model.main.table).where(eq(idColumn(model), key)) as Row[])[0]
  if (!row) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
  const versionId = requested?.toLowerCase() ?? (row.latestVersionId as string | null)
  if (!versionId) throw validation({ key: 'common.errors.nothingToPublish' }, 'Nothing to publish yet: save first')
  const versionRows = await db.select().from(versions.table)
    .where(and(eq(column(versions.table, 'id'), versionId), eq(column(versions.table, 'parent_id'), key))) as Row[]
  if (!versionRows[0]) throw notFound({ key: 'common.errors.versionNotFound' }, 'Version not found')
  const [snapshot] = await loadData(db, versions, model.fields, versionRows)
  // Its embeds were allowed when it was saved.
  return { versionId, data: await validateData(db, model, snapshot, 'publish', { ...(treeEmbedsActionOf(model.slug) ? { embeds: 'any' as const } : {}), entryId: String(key) }) }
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
  const { versionId, data } = await versionToPublish(ctx.db, model, key, requested, false)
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
    const { versionId, data } = await versionToPublish(tx, model, key, requested, true)
    if (prechecked && prechecked.versionId !== versionId) {
      throw conflict({ key: 'entries.errors.savedWhileChecked' }, 'This was saved again while it was being checked: publish it again')
    }
    const refs = collectReferences(model.fields, data)
    const issues = [
      ...await missingReferenceIssues(tx, refs),
      ...await altTextIssues(tx, refs),
      ...await publishedSlugIssues(tx, model, key, data),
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
  await emitCoreEvent(ctx, 'entry.published', { collection: slug, entry })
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
    await emitCoreEvent(ctx, 'entry.unpublished', { collection: slug, entry })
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
  await emitCoreEvent(ctx, 'entry.deleted', { collection: slug, id: String(key), data: last })
  if (hooks) await ctx.hooks.run(ctx, 'onEntryDelete', { collection: slug, id: String(key) })
}

/** Version history, newest first, without data. Permission: read. NOT_FOUND for unknown entries. */
export async function listEntryVersions(
  ctx: ServiceContext,
  slug: string,
  id: string,
  query: z.input<typeof ListQuery>
): Promise<Paginated<EntryVersionSummary>> {
  const model = resolveModel(slug)
  can(ctx, model, 'read')
  return listVersions(ctx, model, id, query)
}

async function listVersions(ctx: ServiceContext, model: Model, id: string, query: z.input<typeof ListQuery>): Promise<Paginated<EntryVersionSummary>> {
  const key = keyOf(model, id)
  const parsed = parseInput(ListQuery, query)
  const [row] = await ctx.db.select().from(model.main.table).where(eq(idColumn(model), key)) as Row[]
  if (!row) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
  if (!model.versions) return { items: [], total: 0, page: parsed.page, perPage: parsed.perPage }

  const versions = model.versions.table
  const where = eq(column(versions, 'parent_id'), key)
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db
      .select({
        id: column(versions, 'id'),
        note: column(versions, 'version_note'),
        authorId: column(versions, 'version_author_id'),
        authorName: teamMembers.name,
        createdAt: column(versions, 'version_created_at')
      })
      .from(versions)
      .leftJoin(teamMembers, eq(teamMembers.id, column(versions, 'version_author_id')))
      .where(where)
      .orderBy(desc(column(versions, 'version_created_at')), desc(column(versions, 'id')))
      .limit(limit)
      .offset(offset) as Promise<{ id: string, note: string | null, authorId: string | null, authorName: string | null, createdAt: Date }[]>,
    ctx.db.select({ value: count() }).from(versions).where(where)
  ])
  return {
    items: rows.map(version => ({
      id: version.id,
      entryId: String(key),
      note: version.note,
      authorId: version.authorId,
      authorName: version.authorName,
      createdAt: toIso(version.createdAt),
      isPublished: version.id === row.publishedVersionId
    })),
    total: total?.value ?? 0,
    page: parsed.page,
    perPage: parsed.perPage
  }
}

/** One snapshot with data (preview, diff). Permission: read. NOT_FOUND unless it belongs to the entry. */
export async function getEntryVersion(ctx: ServiceContext, slug: string, id: string, versionId: string, options: { locale?: string } = {}): Promise<EntryVersion> {
  const model = resolveModel(slug)
  can(ctx, model, 'read')
  return readVersionIn(ctx.db, model, id, versionId, options.locale)
}

/** A version with its text in `locale` (falling back where missing); the default language without one. */
async function readVersionIn(db: DbOrTx, model: Model, id: string, versionId: string, requested: string | undefined): Promise<EntryVersion> {
  const locale = await languageOf(db, requested)
  const version = await readVersion(db, model, keyOf(model, id), versionId)
  if (!locale) return version
  const { translations, ...rest } = version
  return inLanguage(model, rest, locale, translations)
}

async function readVersion(db: DbOrTx, model: Model, key: Key, versionId: string): Promise<EntryVersion & { translations: Translations }> {
  const versionKey = normalizeUuid(versionId)
  if (!model.versions || !versionKey) throw notFound({ key: 'common.errors.versionNotFound' }, 'Version not found')
  const versions = model.versions.table
  const rows = await db.select().from(versions)
    .where(and(eq(column(versions, 'id'), versionKey), eq(column(versions, 'parent_id'), key))) as Row[]
  const version = rows[0]
  if (!version) throw notFound({ key: 'common.errors.versionNotFound' }, 'Version not found')
  const [[data], [translations], [main], author] = await Promise.all([
    loadData(db, model.versions, model.fields, rows),
    loadTranslations(db, model.versions, model.fields, rows),
    db.select({ publishedVersionId: column(model.main.table, 'published_version_id') }).from(model.main.table).where(eq(idColumn(model), key)) as Promise<{ publishedVersionId: string | null }[]>,
    version.versionAuthorId
      ? db.select({ name: teamMembers.name }).from(teamMembers).where(eq(teamMembers.id, version.versionAuthorId as string))
      : Promise.resolve([])
  ])
  return {
    id: versionKey,
    entryId: String(key),
    note: (version.versionNote as string | null) ?? null,
    authorId: (version.versionAuthorId as string | null) ?? null,
    authorName: author[0]?.name ?? null,
    createdAt: toIso(version.versionCreatedAt as Date),
    isPublished: main?.publishedVersionId === versionKey,
    data: data!,
    translations: translations!
  }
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
  const data = await validateData(ctx.db, model, version.data, 'draft', { ...await treeRights(ctx, model, async () => (await readEntry(ctx.db, model, key))?.data), entryId: String(key) })
  const when = version.createdAt.slice(0, 16).replace('T', ' ')
  const note = `Restored from ${when}${version.authorName ? ` (${version.authorName})` : ''}`
  return saveData(ctx, model, key, data, input.baseVersionId, note, 'restore', { restoredFrom: version.id }, hooks, version.translations)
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

// ─── public read API ──────────────────────────────────────────────────────────────────────────────

interface PublishedRow { id: string, data: Data, publishedAt: Date, updatedAt: Date }

/** Published rows in another language than the default: their text translated, falling back where missing. */
async function translatePublished(db: DbOrTx, model: Model, side: Side, rows: Row[], published: PublishedRow[], locale: string | undefined): Promise<PublishedRow[]> {
  if (!locale || !hasTranslatable(model.fields)) return published
  const translations = await loadTranslations(db, side, model.fields, rows)
  return published.map((row, index) => ({ ...row, data: applyTranslation(model.fields, row.data, translations[index]![locale]).data }))
}

/**
 * Published content of `model`: the versions table joined on `published_version_id` (never drafts); collections
 * without drafts read the main table (always live). `condition`/`order` use versions columns for fields and main
 * columns for `id` and system keys.
 */
async function readPublished(
  db: DbOrTx,
  model: Model,
  condition: SQL | undefined,
  order: SQL[] = [],
  page?: { limit: number, offset: number },
  locale?: string
): Promise<PublishedRow[]> {
  const main = model.main.table
  if (!model.versions) {
    let query = db.select().from(main).where(condition).orderBy(...order).$dynamic()
    if (page) query = query.limit(page.limit).offset(page.offset)
    const rows = await query as Row[]
    const data = await loadData(db, model.main, model.fields, rows)
    const published = rows.map((row, index) => ({ id: String(row.id), data: data[index]!, publishedAt: row.updatedAt as Date, updatedAt: row.updatedAt as Date }))
    return translatePublished(db, model, model.main, rows, published, locale)
  }
  const versions = model.versions.table
  let query = db
    .select({ version: versions, entryId: idColumn(model), publishedAt: column(main, 'published_at') })
    .from(versions)
    .innerJoin(main, eq(column(main, 'published_version_id'), column(versions, 'id')))
    .where(condition)
    .orderBy(...order)
    .$dynamic()
  if (page) query = query.limit(page.limit).offset(page.offset)
  const rows = await query as { version: Row, entryId: string | number, publishedAt: Date }[]
  const data = await loadData(db, model.versions, model.fields, rows.map(row => row.version))
  const published = rows.map((row, index) => ({
    id: String(row.entryId),
    data: data[index]!,
    publishedAt: row.publishedAt,
    updatedAt: row.version.versionCreatedAt as Date
  }))
  return translatePublished(db, model, model.versions, rows.map(row => row.version), published, locale)
}

async function countPublished(db: DbOrTx, model: Model, condition: SQL | undefined): Promise<number> {
  const main = model.main.table
  const query = model.versions
    ? db.select({ value: count() }).from(model.versions.table).innerJoin(main, eq(column(main, 'published_version_id'), column(model.versions.table, 'id'))).where(condition)
    : db.select({ value: count() }).from(main).where(condition)
  const [total] = await query
  return total?.value ?? 0
}

/** The collection's public model, or NOT_FOUND (a collection without `publicApi` is not revealed). */
function publicModel(ctx: ServiceContext, slug: string): Model {
  let model: Model
  try {
    model = resolveModel(slug)
  } catch {
    throw notFound()
  }
  if (!model.config.publicApi) throw notFound()
  // A plugin's own actor that may read the published site (`content.read` in its `uses`) reads any public collection's
  // published entries, as the read API serves them to a read token (decision 0013: the website plugin's item pages of
  // another plugin's collection); never their drafts, which need the collection's own read action.
  if (ctx.actor?.role === 'plugin' && checkCan(ctx.actor, 'content.read')) return model
  can(ctx, model, 'read')
  return model
}

/** The model as the public API may query it: only `publicApi.fields` (all fields when it is not set). */
function publicView(model: Model): Model {
  const fields = model.config.publicApi && model.config.publicApi.fields
  if (!fields) return model
  const allowed = new Set<string>(fields)
  return {
    ...model,
    fields: model.fields.filter(field => allowed.has(field.name)),
    titleField: model.titleField && allowed.has(model.titleField) ? model.titleField : null
  }
}

/** The collection's default sort, unless it sorts on a field the public API hides. */
function publicDefaultSort(model: Model): string {
  const fallback = model.drafts ? '-publishedAt' : '-updatedAt'
  const sort = model.config.admin?.defaultSort
  if (!sort) return fallback
  const name = sort.replace(/^-/, '').split('.')[0]!
  const hidden = model.fields.some(field => field.name === name) && !publicView(model).fields.some(field => field.name === name)
  return hidden ? fallback : sort
}

/** Media and page links referenced by published data, resolved like `getPublicPage`; `publicApi.fields` applied. */
async function toPublicEntries(ctx: ServiceContext, model: Model, rows: PublishedRow[], locale?: string): Promise<PublishedEntry[]> {
  const allowed = model.config.publicApi && model.config.publicApi.fields ? new Set<string>(model.config.publicApi.fields) : null
  const visible = rows.map(row => (allowed ? Object.fromEntries(Object.entries(row.data).filter(([key]) => allowed.has(key))) : { ...row.data }))

  const refs = visible.map((data) => {
    const collected = collectReferences(model.fields, data)
    // Field links, and links anywhere else in the data (populated relations' trees).
    return { media: [...new Set(collected.media.map(ref => ref.id))], links: [...collected.links, ...findEntryLinks(data)] }
  })
  const mediaIds = [...new Set(refs.flatMap(ref => ref.media))]
  const media = new Map<string, PublishedMedia>()
  for (let i = 0; i < mediaIds.length; i += 100) {
    for (const item of await getPublicMedia(ctx, mediaIds.slice(i, i + 100), locale)) media.set(item.id, item)
  }
  const paths = await entryLinks().paths(ctx, refs.flatMap(ref => ref.links), locale)

  return rows.map((row, index) => ({
    id: row.id,
    collection: model.slug,
    data: visible[index]!,
    media: Object.fromEntries(refs[index]!.media.filter(id => media.has(id)).map(id => [id, media.get(id)!])),
    links: Object.fromEntries(refs[index]!.links.filter(link => paths.has(link.id)).map(link => [link.id, paths.get(link.id)!])),
    publishedAt: toIso(row.publishedAt),
    updatedAt: toIso(row.updatedAt)
  }))
}

/**
 * Published entries for the site build (read token).
 * - The collection must have `publicApi` (else NOT_FOUND — do not reveal it exists). Permission: read.
 * - Reads the **versions** table joined on `published_version_id` (published content only, never drafts).
 * - Returns only `publicApi.fields` when set, and filters, searches and sorts only on those.
 * - `internal.where`: a filter of SHADE's own server code on any field (data sources leave item templates out); never
 *   from a request.
 * - Media (`getPublicMedia`) and page links resolved per entry.
 */
export async function listPublicEntries(
  ctx: ServiceContext,
  slug: string,
  query: PublishedEntryListOptions,
  internal: { where?: EntryFilter } = {}
): Promise<Paginated<PublishedEntry>> {
  const model = publicModel(ctx, slug)
  const parsed = parseInput(ParsedPublishedEntryListQuery, query)
  const locale = await publicLanguage(ctx.db, parsed.locale)
  const fieldsTable = model.versions?.table ?? model.main.table
  // Filters, search and sort see only the public fields: a hidden field may not be probed one filter at a time.
  const visible = publicView(model)
  const condition = and(whereSql(visible, fieldsTable, parsed.where), searchSql(visible, fieldsTable, parsed.search), whereSql(model, fieldsTable, internal.where))
  const order = orderSql(visible, fieldsTable, model.main.table, parsed.sort ?? publicDefaultSort(model), idColumn(model))
  const rows = await readPublished(ctx.db, model, condition, order, pageOf(parsed), locale)
  const total = await countPublished(ctx.db, model, condition)
  await populate(ctx, model.fields, rows.map(row => row.data), parsed.depth, true)
  return { items: await toPublicEntries(ctx, model, rows, locale), total, page: parsed.page, perPage: parsed.perPage }
}

/**
 * One published entry by id, or by the collection's `slugField` value. NOT_FOUND when unpublished. In another
 * language the slug is looked up among that language's translated slugs first, then the default slugs.
 */
export async function getPublicEntry(ctx: ServiceContext, slug: string, idOrSlug: string, options: { locale?: string } = {}): Promise<PublishedEntry> {
  const model = publicModel(ctx, slug)
  const locale = await publicLanguage(ctx.db, options.locale)
  const side = model.versions ?? model.main
  const fieldsTable = side.table
  const uuid = normalizeUuid(idOrSlug)
  let condition: SQL
  if (model.singleton && idOrSlug === String(SINGLETON_ID)) condition = eq(idColumn(model), SINGLETON_ID)
  else if (uuid && !model.singleton) condition = eq(idColumn(model), uuid)
  else if (model.config.slugField) {
    const slugColumn = columnName(model.config.slugField)
    condition = eq(column(fieldsTable, slugColumn), idOrSlug)
    const locales = side.locales['']
    if (locale && locales && getTableColumns(locales)[propertyName(slugColumn)]) {
      const translated = await ctx.db.select({ parentId: column(locales, 'parent_id') }).from(locales)
        .where(and(eq(column(locales, 'locale'), locale), eq(column(locales, slugColumn), idOrSlug))) as { parentId: string | number }[]
      if (translated.length) condition = inArray(column(fieldsTable, 'id'), translated.map(row => row.parentId))
    }
  } else throw notFound()
  const [row] = await readPublished(ctx.db, model, condition, [asc(idColumn(model))], { limit: 1, offset: 0 }, locale)
  if (!row) throw notFound()
  return (await toPublicEntries(ctx, model, [row], locale))[0]!
}

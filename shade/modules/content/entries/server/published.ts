import { and, asc, count, eq, getTableColumns, inArray, sql, type SQL } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import type * as z from 'zod'
import { columnName, listCollections, propertyName, publishedDataSchema } from '../shared/index.ts'
import { EntryFilter, PublishedEntryListQuery, PublishedSummaryQuery, publishedEntrySchema, type PublishedEntry, type PublishedSummary, type PublishedSummaryPage } from '../shared/entries.ts'
import type { Action } from '../../../../kernel/actions.ts'
import type { Paginated } from '../../../../kernel/common.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { notFound, parseInput, validation } from '../../../../kernel/errors.ts'
import { can as checkCan } from '../../../../kernel/permissions.ts'
import { normalizeUuid, pageOf, toIso } from '../../../../kernel/service-helpers.ts'
import type { FieldDescriptor } from '../../fields/index.ts'
import { fieldType, hasTranslatable, isTranslatable } from '../../fields/index.ts'
import type { PublishedMedia } from '../../../../modules/media/media/shared/index.ts'
import { getPublicMedia } from '../../../../modules/media/media/server/index.ts'
import { publicLanguage, readLanguages } from '../../../settings/settings/server/index.ts'
import { can, idColumn, notTrashed, readEntries, SINGLETON_ID } from './entry-rows.ts'
import { orderSql, whereSql } from './filters.ts'
import { searchCondition } from './search-registry.ts'
import { loadData, type Data, type Row } from './mapping.ts'
import { column, resolveModel, type Model, type Side } from './model.ts'
import { entryLinks } from './outside.ts'
import { fieldGuardOf, shown, withoutHidden } from './field-rules.ts'
import { collectReferences, findEntryLinks } from './refs.ts'
import { readVersionIn } from './versions.ts'
import { applyTranslation, loadTranslations } from './translations.ts'
import { db } from './data.ts'

/*
 * What the entries give out beyond the admin: the public read API (published versions only, `publicApi.fields`
 * only) and `populate`, which replaces relation ids with the related entries, for the admin's lists and the public API.
 */

const ParsedPublishedEntryListQuery = PublishedEntryListQuery.extend({ where: EntryFilter.optional() })
export type PublishedEntryListOptions = z.input<typeof ParsedPublishedEntryListQuery>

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
 * or for `published` one without `publicApi`, keeps its plain ids; working copies come without the fields the actor's role
 * hides (decision 0010 point 18). Published targets get only their `publicApi.fields`,
 * in `locale` when one is asked for (the content API's language), falling back where a text is missing.
 */
export async function populate(ctx: ServiceContext, fields: readonly FieldDescriptor[], datas: Data[], depth: number, published: boolean, locale?: string): Promise<void> {
  if (depth <= 0) return
  const handle = db(ctx)
  const slots = datas.flatMap(data => relationSlots(fields, data))
  for (const to of [...new Set(slots.map(slot => slot.to))]) {
    const target = resolveModel(to)
    if (!mayPopulate(ctx, target, published)) continue
    const mine = slots.filter(slot => slot.to === to)
    const ids = [...new Set(mine.flatMap(slot => (slot.many ? slot.holder[slot.key] as string[] : [slot.holder[slot.key] as string])))]
    const loaded = published
      ? await readPublished(handle, target, inArray(idColumn(target), ids), [], undefined, locale)
      : (await readEntries(handle, target, await handle.select().from(target.main.table).where(inArray(idColumn(target), ids)) as Row[]))
          .map(entry => ({ id: entry.id, data: entry.data }))
    const allowed = published && target.config.publicApi && target.config.publicApi.fields ? new Set<string>(target.config.publicApi.fields) : null
    if (allowed) for (const item of loaded) item.data = Object.fromEntries(Object.entries(item.data).filter(([key]) => allowed.has(key)))
    // The admin's reads: the related entries without the fields the actor's role hides (decision 0010 point 18).
    if (!published) {
      const guard = fieldGuardOf(ctx, target)
      for (const item of loaded) item.data = withoutHidden(guard, item.data)
    }
    await populate(ctx, target.fields, loaded.map(item => item.data), depth - 1, published, locale)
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
export async function readPublished(
  db: DbOrTx,
  model: Model,
  condition: SQL | undefined,
  order: SQL[] = [],
  page?: { limit: number, offset: number },
  locale?: string
): Promise<PublishedRow[]> {
  const main = model.main.table
  if (!model.versions) {
    let query = db.select().from(main).where(and(condition, notTrashed(model))).orderBy(...order).$dynamic()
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
    : db.select({ value: count() }).from(main).where(and(condition, notTrashed(model)))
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
  // A module's own actor that may read the published site (`content.read` in its `uses`) reads any public collection's
  // published entries, as the read API serves them to a read token (decision 0012: the website module's item pages of
  // another module's collection); never their drafts, which need the collection's own read action.
  if (ctx.actor?.role === 'package' && checkCan(ctx.actor, 'content.read')) return model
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
  const locale = await publicLanguage(ctx, parsed.locale)
  const fieldsTable = model.versions?.table ?? model.main.table
  // Filters, search and sort see only the public fields: a hidden field may not be probed one filter at a time.
  const visible = publicView(model)
  const found = await searchCondition(db(ctx), model, visible, fieldsTable, parsed.search, { scope: 'published', language: locale ?? (await readLanguages(ctx)).default })
  const condition = and(whereSql(visible, fieldsTable, parsed.where), found.condition, whereSql(model, fieldsTable, internal.where))
  const order = found.order && !parsed.sort ? [found.order] : orderSql(visible, fieldsTable, model.main.table, parsed.sort ?? publicDefaultSort(model), idColumn(model))
  const rows = await readPublished(db(ctx), model, condition, order, pageOf(parsed), locale)
  const total = await countPublished(db(ctx), model, condition)
  await populate(ctx, model.fields, rows.map(row => row.data), parsed.depth, true, locale)
  return { items: await toPublicEntries(ctx, model, rows, locale), total, page: parsed.page, perPage: parsed.perPage }
}

/**
 * The published entry of every collection with a public API the actor may read, as the content API answers it
 * (KA17): for the OpenAPI document an instance gives a read token, from which `shade-types` writes a frontend's types.
 * Sorted by slug; a collection the token may not read is left out, as its list would be NOT_FOUND.
 */
export function publicCollectionSchemas(ctx: ServiceContext): { slug: string, entry: z.ZodObject }[] {
  return listCollections()
    .filter(collection => collection.publicApi && checkCan(ctx.actor, `collections.${collection.slug}.read` as Action))
    .sort((a, b) => a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0)
    .map(collection => ({ slug: collection.slug, entry: publishedEntrySchema(collection.slug, publishedDataSchema(collection)) }))
}

/** A timestamp as ISO text in UTC with milliseconds, the way `Date.toISOString` writes it. */
const isoText = (value: PgColumn): SQL => sql`to_char(${value} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`

/** A plain field of `model` by its path (`seo.noindex`, through groups), or null. */
function plainField(model: Model, path: string): { field: FieldDescriptor, column: string } | null {
  const names = path.split('.')
  let fields = model.fields
  for (const [index, name] of names.entries()) {
    const field = fields.find(candidate => candidate.name === name)
    if (!field) return null
    if (index === names.length - 1) return fieldType(field).scalar ? { field, column: columnName(...names) } : null
    const nested = fieldType(field).nested?.(field)
    if (nested?.table !== 'same') return null
    fields = nested.fields
  }
  return null
}

/**
 * Published entries without their content (read and publish speed RP2): id, slug, title, dates and the plain `fields`
 * asked for, in `locale` with the default language's text where a translation is missing, in the public API's order.
 * One query: the published versions (or the main table without drafts) and the language's translations beside them;
 * no populate, media or links. Same rules as `listPublicEntries`: NOT_FOUND without `publicApi`, the read action, only
 * `publicApi.fields` (a hidden or unknown field is VALIDATION, never left out). Experimental in the module SDK.
 */
export async function listPublishedSummaries(ctx: ServiceContext, slug: string, query: z.input<typeof PublishedSummaryQuery>): Promise<PublishedSummaryPage> {
  const model = publicModel(ctx, slug)
  const parsed = parseInput(PublishedSummaryQuery, query)
  const visible = publicView(model)
  const asked = (parsed.fields ?? []).map((path) => {
    const found = visible.fields.some(field => field.name === path.split('.')[0]) ? plainField(model, path) : null
    if (!found) throw validation(`"${path}" is no public plain field of ${slug}`, [{ path: 'fields', message: `"${path}" is no public plain field` }])
    return { path, ...found }
  })
  const ids = parsed.ids?.map(normalizeUuid).filter((id): id is string => !!id)
  if (ids && !ids.length) return { items: [] }
  const locale = await publicLanguage(ctx, parsed.locale)

  const side = model.versions ?? model.main
  const table = side.table
  const slugField = model.config.slugField && visible.fields.some(field => field.name === model.config.slugField) ? model.config.slugField : null
  const translatable = (name: string) => isTranslatable(model.fields.find(field => field.name === name)!)
  const wanted = [
    ...(slugField ? [{ key: 'slug', column: columnName(slugField), translatable: translatable(slugField) }] : []),
    ...(visible.titleField ? [{ key: 'title', column: columnName(visible.titleField), translatable: translatable(visible.titleField) }] : []),
    ...asked.map(field => ({ key: `field:${field.path}`, column: field.column, translatable: isTranslatable(field.field) }))
  ]
  const locales: PgTable | undefined = locale ? side.locales[''] : undefined
  // The two dates come as the ISO text `toISOString` gives (UTC, milliseconds, cut not rounded), so 20,000 rows need no
  // Date made and formatted again.
  const select: Record<string, PgColumn | SQL> = {
    id: idColumn(model),
    publishedAt: isoText(model.versions ? column(model.main.table, 'published_at') : column(table, 'updated_at')),
    updatedAt: isoText(model.versions ? column(table, 'version_created_at') : column(table, 'updated_at'))
  }
  for (const value of wanted) {
    select[value.key] = column(table, value.column)
    if (locales && value.translatable) select[`translated:${value.key}`] = column(locales, value.column)
  }

  let rows = db(ctx).select(select).from(table).$dynamic()
  if (model.versions) rows = rows.innerJoin(model.main.table, eq(column(model.main.table, 'published_version_id'), column(table, 'id')))
  if (locales && locale) rows = rows.leftJoin(locales, and(eq(column(locales, 'parent_id'), column(table, 'id')), eq(column(locales, 'locale'), locale)))
  // RS5i: paged — one page of summaries, and `next` when more follow (the old call returned the first page).
  const found = await rows
    .where(and(ids ? inArray(idColumn(model), ids) : undefined, model.versions ? undefined : notTrashed(model)))
    .orderBy(...orderSql(visible, table, model.main.table, publicDefaultSort(model), idColumn(model)))
    .limit(parsed.perPage + 1).offset((parsed.page - 1) * parsed.perPage) as Record<string, unknown>[]

  const valueOf = (row: Record<string, unknown>, key: string) => {
    const translated = row[`translated:${key}`]
    return translated === null || translated === undefined || translated === '' ? row[key] ?? null : translated
  }
  const items: PublishedSummary[] = found.slice(0, parsed.perPage).map(row => ({
    id: String(row.id),
    slug: slugField ? (valueOf(row, 'slug') as string | null) : null,
    title: visible.titleField ? (valueOf(row, 'title') as string | null) : null,
    publishedAt: (row.publishedAt ?? row.updatedAt) as string,
    updatedAt: row.updatedAt as string,
    fields: Object.fromEntries(asked.map(field => [field.path, valueOf(row, `field:${field.path}`)]))
  }))
  return { items, ...(found.length > parsed.perPage ? { next: parsed.page + 1 } : {}) }
}

/**
 * One published entry by id, or by the collection's `slugField` value. NOT_FOUND when unpublished. In another
 * language the slug is looked up among that language's published translated slugs first, then the default slugs.
 */
export async function getPublicEntry(ctx: ServiceContext, slug: string, idOrSlug: string, options: { locale?: string } = {}): Promise<PublishedEntry> {
  const model = publicModel(ctx, slug)
  const locale = await publicLanguage(ctx, options.locale)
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
      // Only what is live: an old version's slug is no address, and the default slug still answers then.
      const live = model.versions ? column(model.main.table, 'published_version_id') : idColumn(model)
      const translated = await db(ctx).select({ parentId: column(locales, 'parent_id') }).from(locales)
        .innerJoin(model.main.table, eq(live, column(locales, 'parent_id')))
        .where(and(eq(column(locales, 'locale'), locale), eq(column(locales, slugColumn), idOrSlug))) as { parentId: string | number }[]
      if (translated.length) condition = inArray(column(fieldsTable, 'id'), translated.map(row => row.parentId))
    }
  } else throw notFound()
  const [row] = await readPublished(db(ctx), model, condition, [asc(idColumn(model))], { limit: 1, offset: 0 }, locale)
  if (!row) throw notFound()
  return (await toPublicEntries(ctx, model, [row], locale))[0]!
}

/**
 * One version of an entry, a draft too, in the shape of a published entry (C14: core previews): what the content API
 * would give once it is published. For the preview read only, with the context of the preview's maker, so it shows
 * nothing they could not read in the admin.
 * - The collection must have `publicApi` and drafts (NOT_FOUND otherwise); permission: the collection's read action.
 * - The maker's hidden fields (decision 0010 point 18) and the fields outside `publicApi.fields` are left out.
 * - `locale` may be a hidden language: a preview shows a language being prepared. Media and page links as published;
 *   `publishedAt` and `updatedAt` are the version's time. NOT_FOUND unless the version belongs to the entry.
 */
export async function previewEntryVersion(ctx: ServiceContext, slug: string, id: string, versionId: string, locale?: string): Promise<PublishedEntry> {
  const model = publicModel(ctx, slug)
  if (!model.versions) throw notFound()
  const version = shown(fieldGuardOf(ctx, model), await readVersionIn(db(ctx), model, id, versionId, locale))
  const at = new Date(version.createdAt)
  return (await toPublicEntries(ctx, model, [{ id: version.entryId, data: version.data, publishedAt: at, updatedAt: at }], locale))[0]!
}

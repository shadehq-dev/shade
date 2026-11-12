import { forPlugin, type ServiceContext } from '../../../kernel/context.ts'
import { fromZodError, notFound } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { localParts } from '../../../kernel/time.ts'
import { isAvailable } from '../../../kernel/plugins/switch.ts'
import { fieldType } from '../../../fields/index.ts'
import { listPublicEntries } from '../../entries/server/index.ts'
import { itemPathsOf } from '../../paths/server/index.ts'
import { readSiteSettings } from '../../settings/server/index.ts'
import { type EntryFilter, type FieldDescriptor, buildEntrySchema, getCollection, listCollections, type CollectionConfig } from '../../entries/shared/index.ts'
import type { ValidationIssue } from '../../../kernel/common.ts'
import { DataSourceName, MAX_ITEMS, itemFieldsOf, type DataItem, type DataSourceInfo, type ItemField } from '../shared/sources.ts'

/*
 * The data source registry (decision 0005). Sources return published content only, with validated and capped
 * parameters; sources of a switched-off plugin disappear (0007).
 */

/**
 * Where a source is shown: the page's language (`locale`, undefined: the default language) and the page's own address
 * (`page`: `/en/about`, as its links are; undefined when the frontend doesn't say), so a menu can mark its current
 * item. Both come from the frontend, per page: a static build asks for each page's items.
 */
export interface DataSourceOptions {
  locale?: string
  page?: string
}

export interface DataSource extends DataSourceInfo {
  /** Published items for validated parameters, where `options` says they are shown. At most MAX_ITEMS. */
  resolve: (ctx: ServiceContext, parameters: Record<string, unknown>, options: DataSourceOptions) => Promise<DataItem[]>
}

const registry = new Map<string, DataSource>()

/** Registers a plugin's (or core's) data source. Names are `<plugin>.<name>`. */
export function registerDataSource(source: DataSource): void {
  if (!DataSourceName.safeParse(source.name).success || source.name.startsWith('collection:')) {
    throw new Error(`Data source name "${source.name}" must be <plugin>.<name>`)
  }
  if (registry.has(source.name)) throw new Error(`Data source "${source.name}" is already registered`)
  registry.set(source.name, source)
}

/** Whether a data source of this name is registered. */
export function hasDataSource(name: string): boolean {
  return registry.has(name)
}

/** Forgets a data source a plugin registered (the plugin loader's reset before it loads again). */
export function unregisterDataSource(name: string): void {
  registry.delete(name)
}

/** Test helper. */
export function clearDataSources(): void {
  registry.clear()
}

const settingsSchema = (fields: readonly FieldDescriptor[]) =>
  buildEntrySchema({ slug: 'data-source', labels: { singular: 'Settings', plural: 'Settings' }, fields } as unknown as CollectionConfig, 'publish')

// ─── collections ─────────────────────────────────────────────────────────────────────────────────

/** Fields of a collection a source can sort by: scalar, single-value fields in its public fields. */
function sortableFields(collection: CollectionConfig, item: readonly FieldDescriptor[]): FieldDescriptor[] {
  return item.filter(field => fieldType(field).scalar && !(field.kind === 'relation' && field.many))
}

/** The public fields of a collection, as an item shape. */
function itemFields(collection: CollectionConfig): FieldDescriptor[] {
  const allowed = collection.publicApi && collection.publicApi.fields ? new Set<string>(collection.publicApi.fields) : null
  return collection.fields.filter(field => !allowed || allowed.has(field.name))
}

/** "Any" in a filter: the filter is off. */
const ANY = '*'

/** A filter of a collection source: a setting for one field (top level, or one group deep: `seo.noindex`). */
export interface Filter {
  /** The setting's name: `filterCategory`, `filterSeoNoindex`. */
  name: string
  /** The `where` path: `category`, `seo.noindex`. */
  path: string
  field: FieldDescriptor
  label: string
}

const FILTERABLE = new Set(['select', 'toggle', 'date', 'relation'])

/** Fields a collection source can filter on: choices, yes/no, dates and single relations among its public fields. */
function filtersOf(item: readonly FieldDescriptor[]): Filter[] {
  const pascal = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
  const fits = (field: FieldDescriptor) => FILTERABLE.has(field.kind) && !(field.kind === 'relation' && field.many)
  return item.flatMap((field): Filter[] => {
    if (field.kind === 'group') {
      return field.fields.filter(fits).map(member => ({
        name: `filter${pascal(field.name)}${pascal(member.name)}`,
        path: `${field.name}.${member.name}`,
        field: member,
        label: `${field.label}: ${member.label}`
      }))
    }
    return fits(field) ? [{ name: `filter${pascal(field.name)}`, path: field.name, field, label: field.label ?? field.name }] : []
  })
}

/** The setting editors change for a filter. Choices offer "any" first; a relation filter is off while empty. */
function filterParameter(filter: Filter): FieldDescriptor {
  const choose = (options: { label: string, value: string }[]): FieldDescriptor =>
    ({ kind: 'select', name: filter.name, label: filter.label, required: true, options: [{ label: 'data.filter.any', value: ANY }, ...options], defaultValue: ANY })
  const { field } = filter
  switch (field.kind) {
    case 'select':
      return choose([...field.options])
    case 'toggle':
      return choose([{ label: 'data.filter.yes', value: 'yes' }, { label: 'data.filter.no', value: 'no' }])
    case 'date':
      return choose([{ label: 'data.filter.upcoming', value: 'upcoming' }, { label: 'data.filter.past', value: 'past' }])
    default:
      return { kind: 'relation', name: filter.name, label: filter.label, to: (field as { to: string }).to, help: 'data.filter.relationHelp' }
  }
}

/**
 * The `where` of a collection source's validated settings. Dates compare with the moment of resolving: on the
 * static site that is the build, so "upcoming" is as fresh as the last build. A date without a time compares with
 * today in the site's time zone, not in UTC.
 */
export function filterWhere(filters: readonly Filter[], parameters: Record<string, unknown>, timeZone: string, now = new Date()): EntryFilter {
  const where: EntryFilter = {}
  for (const filter of filters) {
    const value = parameters[filter.name]
    if (value === undefined || value === null || value === ANY || value === '') continue
    const { field } = filter
    if (field.kind === 'toggle') where[filter.path] = { eq: value === 'yes' }
    else if (field.kind === 'date') {
      const moment = field.time ? now.toISOString() : localParts(now, timeZone).date
      where[filter.path] = value === 'upcoming' ? { gte: moment } : { lt: moment }
    } else where[filter.path] = { eq: value }
  }
  return where
}

/** The automatic source of a public collection: newest first by default, up to 12 items, optionally filtered. */
function collectionSource(collection: CollectionConfig): DataSource {
  const item = itemFields(collection)
  const filters = filtersOf(item)
  const sorts = [
    ...(collection.drafts !== false ? [{ label: 'data.sort.newest', value: '-publishedAt' }, { label: 'data.sort.oldest', value: 'publishedAt' }] : [{ label: 'data.sort.changed', value: '-updatedAt' }]),
    ...sortableFields(collection, item).flatMap(field => [
      { label: `${field.label} (A–Z)`, value: field.name },
      { label: `${field.label} (Z–A)`, value: `-${field.name}` }
    ])
  ]
  return {
    name: `collection:${collection.slug}`,
    label: collection.labels.plural,
    ...(collection.itemPages ? { itemPages: true } : {}),
    ...(collection.description ? { description: collection.description } : {}),
    parameters: [
      { kind: 'select', name: 'sort', label: 'data.parameters.sort', required: true, options: sorts, defaultValue: sorts[0]!.value },
      { kind: 'number', name: 'limit', label: 'data.parameters.limit', required: true, min: 1, max: MAX_ITEMS, defaultValue: 12 },
      ...filters.map(filterParameter)
    ],
    item,
    resolve: async (ctx, parameters, { locale }) => {
      const where = filterWhere(filters, parameters, (await readSiteSettings(ctx.db)).timeZone)
      const page = await listPublicEntries(ctx, collection.slug, {
        sort: parameters.sort as string,
        perPage: parameters.limit as number,
        page: 1,
        ...(Object.keys(where).length ? { where } : {}),
        ...(locale ? { locale } : {})
      // Item templates are pages of SHADE, not of the site (decision 0013); their field is not a public one.
      }, collection.templates ? { where: { [collection.templates.collection]: { exists: false } } } : {})
      const pathOf = collection.itemPages ? await itemPathsOf(ctx.db, collection.slug, locale) : null
      const slugOf = (data: Record<string, unknown>) => (collection.slugField ? data[collection.slugField] : null)
      return page.items.map((entry) => {
        const slug = slugOf(entry.data)
        return { id: entry.id, data: entry.data, media: entry.media, links: entry.links, ...(pathOf && typeof slug === 'string' && slug ? { path: pathOf(slug) } : {}) }
      })
    }
  }
}

// ─── reading ─────────────────────────────────────────────────────────────────────────────────────

function allSources(): DataSource[] {
  const collections = listCollections()
    .filter(collection => collection.publicApi && !collection.singleton)
    .map(collectionSource)
  return [...collections, ...registry.values()].filter(source => isAvailable(source.name.replace(/^collection:/, '')))
}

function sourceNamed(name: string): DataSource {
  const source = name.startsWith('collection:')
    ? (() => {
        const collection = getCollection(name.slice('collection:'.length))
        return collection?.publicApi && !collection.singleton ? collectionSource(collection) : undefined
      })()
    : registry.get(name)
  if (!source || !isAvailable(source.name.replace(/^collection:/, ''))) throw notFound(`Unknown data source "${name}"`)
  return source
}

/** Every data source, for the editor (settings forms, bindings). Permission: `content.read`. */
export async function listDataSources(ctx: ServiceContext): Promise<DataSourceInfo[]> {
  assertCan(ctx.actor, 'content.read')
  return allSources().map(({ resolve: _resolve, ...info }) => info)
}

/**
 * Items of a source for the site and the preview (read token). Permission: `content.read`.
 * - NOT_FOUND for unknown sources and those of switched-off plugins.
 * - Parameters are validated against the source's settings (defaults fill missing ones; VALIDATION otherwise)
 *   and the result is capped at MAX_ITEMS.
 */
export async function resolveDataSource(ctx: ServiceContext, name: string, parameters: unknown, options: DataSourceOptions = {}): Promise<DataItem[]> {
  assertCan(ctx.actor, 'content.read')
  const source = sourceNamed(name)
  const parsed = settingsSchema(source.parameters).safeParse(parameters ?? {})
  if (!parsed.success) throw fromZodError(parsed.error)
  // A plugin's source (`<plugin>.<name>`) runs as that plugin; core's (`collection:…`) as itself.
  const owner = name.includes('.') ? name.split('.')[0]! : null
  const items = await source.resolve(owner ? forPlugin(ctx, owner) : ctx, parsed.data as Record<string, unknown>, options)
  return items.slice(0, MAX_ITEMS)
}

/** How the site shows a source's item fields (decision 0005, level 2). NOT_FOUND like `resolveDataSource`. */
export async function dataSourceShape(ctx: ServiceContext, name: string): Promise<ItemField[]> {
  assertCan(ctx.actor, 'content.read')
  return itemFieldsOf(sourceNamed(name).item)
}

export type { DataItem, DataSourceInfo, ItemField } from '../shared/sources.ts'

// ─── lookups for checks ──────────────────────────────────────────────────────────────────────────

/**
 * The data source of this name, when it exists and is on, without its items (decision 0005): its settings and the
 * fields an item has. For a plugin's json field check, which holds for whoever saves, so it reads no permission: the
 * registry is code, not content. Undefined for an unknown source and one of a switched-off plugin.
 */
export function findDataSource(name: string): DataSourceInfo | undefined {
  try {
    const { resolve: _resolve, ...info } = sourceNamed(name)
    return info
  } catch {
    return undefined
  }
}

/**
 * What a data source's settings refuse in `parameters`, as `resolveDataSource` checks them (defaults fill missing ones):
 * each issue's path is within the parameters (`limit`), its message the field's. Empty when they fit.
 */
export function dataSourceParameterIssues(source: Pick<DataSourceInfo, 'parameters'>, parameters: unknown): ValidationIssue[] {
  const parsed = settingsSchema(source.parameters).safeParse(parameters ?? {})
  return parsed.success ? [] : parsed.error.issues.map(issue => ({ path: issue.path.map(String).join('.'), message: issue.message }))
}

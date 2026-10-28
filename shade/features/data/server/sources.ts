import { forPlugin, type ServiceContext } from '../../../kernel/context'
import { fromZodError, notFound } from '../../../kernel/errors'
import { assertCan } from '../../../kernel/permissions'
import { isAvailable } from '../../../kernel/plugins/switch'
import { fieldType } from '../../../fields'
import { listPublicEntries, setDataBlockChecks } from '../../entries/server'
import { itemPathsOf } from '../../paths/server'
import { type EntryFilter, type FieldDescriptor, buildEntrySchema, getCollection, listCollections, type CollectionConfig } from '../../entries/shared'
import { getBlock, isDataBlock } from '../../../blocks'
import type { BlockNode } from '../../../blocks'
import { PAGE_TYPE, SourceLiteral, walkNodes, type NodeTree, type TypeEnvironment } from '@shadestack/tree'
import type { ValidationIssue } from '../../../kernel/common'
import { DataSourceName, MAX_ITEMS, itemFieldsOf, type DataItem, type DataSourceInfo, type ItemField } from '../shared/sources'
import { fieldsExpressionType, SITE_EXPRESSION_TYPE, sourceItemType, VISITOR_EXPRESSION_TYPE } from '../shared/types'

/*
 * The data source registry (decision 0005). Sources return published content only, with validated and capped
 * parameters; sources of a switched-off plugin disappear (0007).
 */

export interface DataSource extends DataSourceInfo {
  /** Published items for validated parameters, in `locale` (undefined: the default language). At most MAX_ITEMS. */
  resolve: (ctx: ServiceContext, parameters: Record<string, unknown>, options: { locale?: string }) => Promise<DataItem[]>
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
 * static site that is the build, so "upcoming" is as fresh as the last build.
 */
export function filterWhere(filters: readonly Filter[], parameters: Record<string, unknown>, now = new Date()): EntryFilter {
  const where: EntryFilter = {}
  for (const filter of filters) {
    const value = parameters[filter.name]
    if (value === undefined || value === null || value === ANY || value === '') continue
    const { field } = filter
    if (field.kind === 'toggle') where[filter.path] = { eq: value === 'yes' }
    else if (field.kind === 'date') {
      const moment = field.time ? now.toISOString() : now.toISOString().slice(0, 10)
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
      const where = filterWhere(filters, parameters)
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
export async function resolveDataSource(ctx: ServiceContext, name: string, parameters: unknown, options: { locale?: string } = {}): Promise<DataItem[]> {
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

export type { DataItem, DataSourceInfo, ItemField } from '../shared/sources'

// ─── checks on save ──────────────────────────────────────────────────────────────────────────────

/**
 * What a node tree's bindings may read when it is saved in an entry with these fields (decisions 0005, 0014), for
 * `createExpressionChecker`: the entry's own fields (`entry.title`), or, in an item template (`itemSource`, its
 * collection's source, decision 0013), the item it is shown for (`sourceItemType`: nothing when the source is gone);
 * the site (`site.name`), the page in each language (`page.languages`, `PAGE_TYPE`, editor plan C5c) and the items of each data
 * source that exists and is on (an Each's `post.title`, `sourceItemType`), and inside a server island the visitor
 * (`VISITOR_EXPRESSION_TYPE`: signed in, name, email). Nothing else.
 */
export function treeTypes(fields: readonly FieldDescriptor[], itemSource?: string): TypeEnvironment {
  const sourceItem = (name: string) => {
    try {
      return sourceItemType(sourceNamed(name).item)
    } catch {
      return undefined
    }
  }
  const entry = itemSource ? sourceItem(itemSource) : fieldsExpressionType(fields)
  return {
    ...(entry ? { entry } : {}),
    site: SITE_EXPRESSION_TYPE,
    page: PAGE_TYPE,
    visitor: VISITOR_EXPRESSION_TYPE,
    sources: ({ source }) => sourceItem(source)
  }
}

/** Item field names of a source, or undefined when there is no such source (for `validateBlockTree`). */
export function dataSourceFields(name: string): { name: string, kind: string }[] | undefined {
  try {
    return sourceNamed(name).item.map(field => ({ name: field.name, kind: field.kind }))
  } catch {
    return undefined
  }
}

/**
 * Problems with the data blocks of a validated tree: an unknown source, settings the source refuses, or fields to
 * show that its items do not have. Checked
 * when content is saved, so a page never reaches the site build with a list it cannot resolve. Issue paths are
 * under `base` (`content.2.props.parameters.limit`).
 */
export function dataBlockIssues(tree: readonly BlockNode[], base: string): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const visit = (nodes: readonly BlockNode[], at: string) => nodes.forEach((node, index) => {
    const path = `${at}.${index}`
    const definition = getBlock(node.type)
    const source = node.props.source
    if (definition && isDataBlock(definition) && typeof source === 'string' && source) {
      let found: DataSource | undefined
      try {
        found = sourceNamed(source)
      } catch {
        issues.push({ path: `${path}.props.source`, message: `${definition.label}: the data source "${source}" does not exist` })
      }
      if (found) {
        const parsed = settingsSchema(found.parameters).safeParse(node.props.parameters ?? {})
        if (!parsed.success) {
          for (const issue of parsed.error.issues) {
            issues.push({ path: [path, 'props', 'parameters', ...issue.path.map(String)].join('.'), message: `${definition.label}: ${issue.message}` })
          }
        }
        const names = new Set(found.item.map(field => field.name))
        const show = Array.isArray(node.props.show) ? node.props.show as { field?: unknown }[] : []
        show.forEach((entry, at) => {
          if (!names.has(String(entry.field))) issues.push({ path: `${path}.props.show.${at}.field`, message: `${definition.label}: items of "${source}" have no field "${String(entry.field)}"` })
        })
      }
    }
    if (node.children) visit(node.children, `${path}.children`)
  })
  visit(tree, base)
  return issues
}

/**
 * Problems with the data sources written in a node tree (`{ source, parameters }`, decisions 0005, 0014): an Each's,
 * and a component instance's source property (editor plan C5). The node tree checks only their shape (0014), so core
 * checks that the source exists (and is on) and takes those parameters, as it does for a List block's. An Each over a
 * binding (`entry.items`, a component's source property in its own tree) is the expression checker's. Issue paths are
 * under `base` (`content.nodes.2.source.value.parameters.limit`).
 */
export function eachSourceIssues(tree: NodeTree, base: string): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const paths = new Map<string, string>()
  walkNodes(tree, (node, { parentId, list, index }) => {
    const parentPath = parentId === null ? `${base}.nodes` : `${paths.get(parentId)}.${list.startsWith('slot:') ? `slots.${list.slice(5)}` : list}`
    const path = `${parentPath}.${index}`
    paths.set(node.id, path)
    if (node.type === 'each' && node.source.kind === 'literal') check(node.source.value, `${path}.source.value`)
    if (node.type === 'component') {
      for (const [name, value] of Object.entries(node.props ?? {})) {
        const literal = value.kind === 'literal' ? SourceLiteral.safeParse(value.value) : undefined
        if (literal?.success) check(literal.data, `${path}.props.${name}.value`)
      }
    }
  })
  function check({ source, parameters }: SourceLiteral, at: string) {
    let found: DataSource | undefined
    try {
      found = sourceNamed(source)
    } catch {
      issues.push({ path: `${at}.source`, message: `The data source "${source}" does not exist` })
      return
    }
    const parsed = settingsSchema(found.parameters).safeParse(parameters ?? {})
    if (!parsed.success) {
      for (const issue of parsed.error.issues) issues.push({ path: [at, 'parameters', ...issue.path.map(String)].join('.'), message: `${found.label}: ${issue.message}` })
    }
  }
  return issues
}

// Entries validates blocks fields with these (decision 0004: data registers, entries asks).
setDataBlockChecks({ sourceFields: dataSourceFields, issues: dataBlockIssues, eachIssues: eachSourceIssues, treeTypes })

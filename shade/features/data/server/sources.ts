import type { ServiceContext } from '../../../platform/context'
import { fromZodError, notFound } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { isAvailable } from '../../../platform/plugins/switch'
import { fieldType } from '../../../fields/shared'
import { listPublicEntries } from '../../entries/server/collections'
import { buildEntrySchema, getCollection, listCollections, type CollectionConfig } from '../../entries/shared'
import type { FieldDescriptor } from '../../entries/shared/fields'
import { getBlock } from '../../../blocks/registry'
import type { BlockNode } from '../../../blocks/types'
import type { ValidationIssue } from '../../../platform/common'
import { DataSourceName, MAX_ITEMS, type DataItem, type DataSourceInfo } from '../shared/sources'

/*
 * The data source registry (decision 0013). Sources return published content only, with validated and capped
 * parameters; sources of a switched-off plugin disappear (0011).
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

/** The automatic source of a public collection: newest first by default, up to 12 items. */
function collectionSource(collection: CollectionConfig): DataSource {
  const item = itemFields(collection)
  const sorts = [
    ...(collection.drafts !== false ? [{ label: 'Newest first', value: '-publishedAt' }, { label: 'Oldest first', value: 'publishedAt' }] : [{ label: 'Recently changed', value: '-updatedAt' }]),
    ...sortableFields(collection, item).flatMap(field => [
      { label: `${field.label} (A–Z)`, value: field.name },
      { label: `${field.label} (Z–A)`, value: `-${field.name}` }
    ])
  ]
  return {
    name: `collection:${collection.slug}`,
    label: collection.labels.plural,
    ...(collection.description ? { description: collection.description } : {}),
    parameters: [
      { kind: 'select', name: 'sort', label: 'Order', required: true, options: sorts, defaultValue: sorts[0]!.value },
      { kind: 'number', name: 'limit', label: 'Number of items', required: true, min: 1, max: MAX_ITEMS, defaultValue: 12 }
    ],
    item,
    resolve: async (ctx, parameters, { locale }) => {
      const page = await listPublicEntries(ctx, collection.slug, { sort: parameters.sort as string, perPage: parameters.limit as number, page: 1, ...(locale ? { locale } : {}) })
      return page.items.map(entry => ({ id: entry.id, data: entry.data, media: entry.media, links: entry.links }))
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

/** Every data source, for the editor (settings forms, bindings). Permission: `pages.read`. */
export async function listDataSources(ctx: ServiceContext): Promise<DataSourceInfo[]> {
  assertCan(ctx.actor, 'pages.read')
  return allSources().map(({ resolve: _resolve, ...info }) => info)
}

/**
 * Items of a source for the site and the preview (read token). Permission: `pages.read`.
 * - NOT_FOUND for unknown sources and those of switched-off plugins.
 * - Parameters are validated against the source's settings (defaults fill missing ones; VALIDATION otherwise)
 *   and the result is capped at MAX_ITEMS.
 */
export async function resolveDataSource(ctx: ServiceContext, name: string, parameters: unknown, options: { locale?: string } = {}): Promise<DataItem[]> {
  assertCan(ctx.actor, 'pages.read')
  const source = sourceNamed(name)
  const parsed = settingsSchema(source.parameters).safeParse(parameters ?? {})
  if (!parsed.success) throw fromZodError(parsed.error)
  const items = await source.resolve(ctx, parsed.data as Record<string, unknown>, options)
  return items.slice(0, MAX_ITEMS)
}

export type { DataItem, DataSourceInfo } from '../shared/sources'

// ─── checks on save ──────────────────────────────────────────────────────────────────────────────

/** Item field names of a source, or undefined when there is no such source (for `validateBlockTree`). */
export function dataSourceFields(name: string): string[] | undefined {
  try {
    return sourceNamed(name).item.map(field => field.name)
  } catch {
    return undefined
  }
}

/**
 * Problems with the data blocks of a validated tree: an unknown source, or settings the source refuses. Checked
 * when content is saved, so a page never reaches the site build with a list it cannot resolve. Issue paths are
 * under `base` (`content.2.props.parameters.limit`).
 */
export function dataBlockIssues(tree: readonly BlockNode[], base: string): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const visit = (nodes: readonly BlockNode[], at: string) => nodes.forEach((node, index) => {
    const path = `${at}.${index}`
    const definition = getBlock(node.type)
    const source = node.props.source
    if (definition?.itemTemplate && typeof source === 'string' && source) {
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
      }
    }
    if (node.children) visit(node.children, `${path}.children`)
  })
  visit(tree, base)
  return issues
}

import { fieldType, SEARCH_WEIGHTS, type FieldDescriptor, type SharedFieldType } from '../../../fields/index.ts'
import type { CollectionConfig } from './define.ts'
import { planCollection, type TablePlan } from './plan.ts'
import { columnName, RESERVED_NAMES, snakeCase, tableName } from './naming.ts'
import { fieldSchema } from './zod.ts'

// Filled once at startup (API) or at import time (admin, site).
const registry = new Map<string, CollectionConfig>()

/**
 * Registers collections after `validateCollections` passed. Throws on duplicate slugs.
 * The API registers the instance's content config plus module collections at startup.
 */
export function registerCollections(collections: readonly CollectionConfig[]): void {
  for (const collection of collections) {
    if (registry.has(collection.slug)) throw new Error(`Collection "${collection.slug}" is already registered`)
    registry.set(collection.slug, collection)
  }
}

export function getCollection(slug: string): CollectionConfig | undefined {
  return registry.get(slug)
}

export function listCollections(): CollectionConfig[] {
  return [...registry.values()]
}

/** Test helper. */
export function clearCollections(): void {
  registry.clear()
}

/** Tables owned by core (shade/db): no collection or child table may take these names. */
const CORE_TABLES = new Set(['team_members', 'accounts', 'auth_sessions', 'team_credentials', 'auth_verifications', 'auth_two_factors', 'auth_passkeys', 'rate_limits', 'idempotency_keys', 'api_tokens', 'audit_log', 'theme', 'settings', 'deploys', 'media'])

const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
const CAMEL = /^[a-z][a-zA-Z0-9]*$/

/** Field kinds whose value is text a search can weigh. */
const SEARCHABLE_KINDS: ReadonlySet<string> = new Set(['text', 'textarea', 'slug', 'richtext', 'email', 'emails', 'url', 'json'])

/**
 * Checks a whole content model before it is registered or generated. Throws one Error listing every problem:
 * - slugs: kebab-case, unique, not a core table (`accounts`, `media`, …); every planned table name unique across
 *   the model, and ≤ 63 bytes like every other identifier (`planCollection` checks lengths).
 * - field names: camelCase, unique per table (group members become prefixed columns of the same table, so
 *   `seo.title` and a top-level `seoTitle` clash), not in RESERVED_NAMES once snake_cased.
 * - relation `to` names an existing collection; singletons cannot be relation targets.
 * - `titleField` / `slugField` exist at the top level and are text/slug fields; `slugField` should be `unique`.
 * - `index`/`unique` only on scalar kinds; `listColumns`, `indexes` and `publicApi.fields` reference real fields.
 * - `ai.write` requires `drafts` (AI only ever writes drafts).
 * - `search` takes a weight only on a field that holds text (decision 0005 point 12).
 * - `required` is refused on groups and toggles (it would do nothing); `defaultValue` must pass the field's schema.
 * - The `ai` option needs the matching grants in `access.ai` (read; create and update for `ai.write`): without them
 *   the ai role has no permission on the collection, and the MCP tools refuse it whatever the option says.
 */
export function validateCollections(collections: readonly CollectionConfig[]): void {
  const problems: string[] = []
  const bySlug = new Map<string, CollectionConfig>()
  const tableOwners = new Map<string, string>()

  for (const collection of collections) {
    const where = `Collection "${collection.slug}"`
    if (!KEBAB.test(collection.slug)) problems.push(`${where}: slug must be kebab-case`)
    if (bySlug.has(collection.slug)) problems.push(`${where}: duplicate slug`)
    bySlug.set(collection.slug, collection)
    const table = tableName(collection.slug)
    if (CORE_TABLES.has(table) || RESERVED_NAMES.has(table)) problems.push(`${where}: slug "${collection.slug}" is reserved`)
  }

  for (const collection of collections) {
    const where = `Collection "${collection.slug}"`
    const top = new Map(collection.fields.map(field => [field.name, field]))

    /** `prefix`: enclosing group names within the current table; `columns`: names taken in that table. */
    const visit = (fields: readonly FieldDescriptor[], path: string[], prefix: string[], columns: Set<string>) => {
      for (const field of fields) {
        const label = `${where}, field "${[...path, field.name].join('.')}"`
        if (!CAMEL.test(field.name)) problems.push(`${label}: name must be camelCase`)
        if (RESERVED_NAMES.has(snakeCase(field.name))) problems.push(`${label}: "${snakeCase(field.name)}" is a reserved name`)
        const column = columnName(...prefix, field.name)
        if (columns.has(column)) problems.push(`${label}: name clashes with another field ("${column}")`)
        columns.add(column)
        const type = fieldType(field)
        if ((field.index || field.unique) && !type.scalar) {
          problems.push(`${label}: index/unique is only allowed on scalar fields`)
        }

        if (field.translatable && type.translatable === undefined) problems.push(`${label}: ${field.kind} fields cannot be translated`)
        // A search weight (decision 0005 point 12) belongs to a field that holds text; `false` turns any field, group or repeater off.
        if (field.search !== undefined && field.search !== false) {
          if (!SEARCH_WEIGHTS.includes(field.search)) problems.push(`${label}: search must be A, B, C, D or false`)
          else if (!SEARCHABLE_KINDS.has(field.kind)) problems.push(`${label}: a ${field.kind} field holds no text to search: use search: false or leave it out`)
        }
        // A group is never empty and a toggle is always true or false: `required` would promise a check that never runs.
        if (field.required && (field.kind === 'group' || field.kind === 'toggle')) problems.push(`${label}: required has no effect on a ${field.kind} field`)
        // A default must be a valid value, or every new entry would fail on its first save.
        if (field.defaultValue !== undefined && !fieldSchema(field, 'draft').safeParse(field.defaultValue).success) {
          problems.push(`${label}: defaultValue is not a valid ${field.kind} value`)
        }
        type.validate?.(field, { label, problems, collections: bySlug })
        const nested = type.nested?.(field)
        if (nested?.table === 'same') visit(nested.fields, [...path, field.name], [...prefix, field.name], columns)
        else if (nested) visit(nested.fields, [...path, field.name], [], new Set())
      }
    }
    visit(collection.fields, [], [], new Set())

    const checkTop = (name: string | undefined, what: string, allowed: (type: SharedFieldType) => boolean | undefined) => {
      if (name === undefined) return undefined
      const field = top.get(name)
      if (!field) problems.push(`${where}: ${what} "${name}" is not a top-level field`)
      else if (!allowed(fieldType(field))) problems.push(`${where}: ${what} "${name}" must be a text or slug field`)
      return field
    }
    checkTop(collection.titleField, 'titleField', type => type.title)
    const slugField = checkTop(collection.slugField, 'slugField', type => type.slugSource)
    if (slugField && !slugField.unique) problems.push(`${where}: slugField "${slugField.name}" should be unique`)

    const listable = new Set([...top.keys(), 'status', 'createdAt', 'updatedAt', 'publishedAt'])
    for (const name of collection.admin?.listColumns ?? []) {
      if (!listable.has(name)) problems.push(`${where}: listColumns references unknown field "${name}"`)
    }
    for (const definition of collection.indexes ?? []) {
      for (const name of definition.fields) {
        const field = top.get(name)
        if (!field || !fieldType(field).scalar) problems.push(`${where}: indexes reference "${name}", which is not a top-level scalar field`)
      }
      for (const [name, value] of Object.entries(definition.where ?? {})) {
        const field = top.get(name)
        if (!field || !fieldType(field).scalar) problems.push(`${where}: an index's where references "${name}", which is not a top-level scalar field`)
        if (!['string', 'boolean'].includes(typeof value) && !Number.isFinite(value)) problems.push(`${where}: an index's where gives "${name}" a value that is not a text, a number or on/off`)
      }
    }
    if (collection.publicApi) {
      for (const name of collection.publicApi.fields ?? []) {
        if (!top.has(name)) problems.push(`${where}: publicApi.fields references unknown field "${name}"`)
      }
    }
    if (collection.itemPages && (!collection.slugField || !collection.publicApi || collection.singleton)) {
      problems.push(`${where}: itemPages needs a slugField and publicApi, and no singleton`)
    }
    // Item templates (decision 0013): the collection's own top-level fields, a text and a slug.
    if (collection.templates) {
      const { collection: forField, path } = collection.templates
      if (top.get(forField)?.kind !== 'text') problems.push(`${where}: templates.collection "${forField}" must be a top-level text field`)
      if (top.get(path)?.kind !== 'slug') problems.push(`${where}: templates.path "${path}" must be a top-level slug field`)
    }
    if (collection.linkable && (!collection.publicApi || collection.singleton)) problems.push(`${where}: linkable needs publicApi, and no singleton`)
    if (collection.ai && collection.ai.write && collection.drafts === false) {
      problems.push(`${where}: ai.write requires drafts (AI only ever writes drafts)`)
    }
    if (collection.ai) {
      const granted = new Set<string>(collection.access?.ai ?? [])
      const needed = [...(collection.ai.read ? ['read'] : []), ...(collection.ai.write ? ['create', 'update'] : [])]
      const missing = needed.filter(verb => !granted.has(verb))
      if (missing.length) problems.push(`${where}: the ai option needs access.ai to grant ${missing.join(', ')}`)
    }

    // Table names: unique across the whole model (a child table may not shadow another collection's table).
    try {
      const plan = planCollection(collection)
      const claim = (table: TablePlan) => {
        const owner = tableOwners.get(table.name)
        if (owner) problems.push(`${where}: table "${table.name}" clashes with collection "${owner}"`)
        else if (CORE_TABLES.has(table.name)) problems.push(`${where}: table "${table.name}" clashes with a core table`)
        tableOwners.set(table.name, collection.slug)
        table.children.forEach(claim)
      }
      claim(plan.main)
      if (plan.versions) claim(plan.versions)
    } catch (error) {
      problems.push((error as Error).message)
    }
  }

  if (problems.length) throw new Error(`Invalid content model:\n${problems.map(problem => `- ${problem}`).join('\n')}`)
}

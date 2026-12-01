import { fieldType, SEARCH_WEIGHTS, type FieldDescriptor, type SharedFieldType } from '../../../fields/index.ts'
import { COLLECTION_VERBS, NAV_SECTIONS, type CollectionConfig } from './define.ts'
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
const CORE_TABLES = new Set(['team_members', 'accounts', 'team_sessions', 'team_credentials', 'team_verifications', 'team_two_factors', 'team_passkeys', 'idempotency_keys', 'api_tokens', 'audit_log', 'settings', 'media'])

const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
const CAMEL = /^[a-z][a-zA-Z0-9]*$/

/** Field kinds whose value is text a search can weigh. */
const SEARCHABLE_KINDS: ReadonlySet<string> = new Set(['text', 'textarea', 'slug', 'richtext', 'email', 'emails', 'url', 'json'])

/** What is checked of one collection: its name for the messages, its top-level fields, and the problems found so far. */
interface Check {
  collection: CollectionConfig
  where: string
  top: ReadonlyMap<string, FieldDescriptor>
  problems: string[]
}

/** The slugs: kebab-case, unique, not a core table. Returns the collections by slug. */
function checkSlugs(collections: readonly CollectionConfig[], problems: string[]): Map<string, CollectionConfig> {
  const bySlug = new Map<string, CollectionConfig>()
  for (const collection of collections) {
    const where = `Collection "${collection.slug}"`
    if (!KEBAB.test(collection.slug)) problems.push(`${where}: slug must be kebab-case`)
    if (bySlug.has(collection.slug)) problems.push(`${where}: duplicate slug`)
    bySlug.set(collection.slug, collection)
    const table = tableName(collection.slug)
    if (CORE_TABLES.has(table) || RESERVED_NAMES.has(table)) problems.push(`${where}: slug "${collection.slug}" is reserved`)
  }
  return bySlug
}

/** A field's name: camelCase, not reserved once snake_cased, and its column not taken in the table. */
function checkFieldName(label: string, field: FieldDescriptor, prefix: readonly string[], columns: Set<string>, problems: string[]): void {
  if (!CAMEL.test(field.name)) problems.push(`${label}: name must be camelCase`)
  if (RESERVED_NAMES.has(snakeCase(field.name))) problems.push(`${label}: "${snakeCase(field.name)}" is a reserved name`)
  const column = columnName(...prefix, field.name)
  if (columns.has(column)) problems.push(`${label}: name clashes with another field ("${column}")`)
  columns.add(column)
}

/** A search weight (decision 0008 point 12) belongs to a field that holds text; `false` turns any field, group or repeater off. */
function checkSearch(label: string, field: FieldDescriptor, problems: string[]): void {
  if (field.search === undefined || field.search === false) return
  if (!SEARCH_WEIGHTS.includes(field.search)) problems.push(`${label}: search must be A, B, C, D or false`)
  else if (!SEARCHABLE_KINDS.has(field.kind)) problems.push(`${label}: a ${field.kind} field holds no text to search: use search: false or leave it out`)
}

/** What a field's kind allows: index and unique, translation, a search weight, `required` and its default. */
function checkFieldKind(label: string, field: FieldDescriptor, type: SharedFieldType, problems: string[]): void {
  if ((field.index || field.unique) && !type.scalar) {
    problems.push(`${label}: index/unique is only allowed on scalar fields`)
  }

  if (field.translatable && type.translatable === undefined) problems.push(`${label}: ${field.kind} fields cannot be translated`)
  checkSearch(label, field, problems)
  // A group is never empty and a toggle is always true or false: `required` would promise a check that never runs.
  if (field.required && (field.kind === 'group' || field.kind === 'toggle')) problems.push(`${label}: required has no effect on a ${field.kind} field`)
  // A default must be a valid value, or every new entry would fail on its first save.
  if (field.defaultValue !== undefined && !fieldSchema(field, 'draft').safeParse(field.defaultValue).success) {
    problems.push(`${label}: defaultValue is not a valid ${field.kind} value`)
  }
}

/** `prefix`: enclosing group names within the current table; `columns`: names taken in that table. */
function checkFields(check: Check, bySlug: ReadonlyMap<string, CollectionConfig>, fields: readonly FieldDescriptor[], path: string[], prefix: string[], columns: Set<string>): void {
  const { where, problems } = check
  for (const field of fields) {
    const label = `${where}, field "${[...path, field.name].join('.')}"`
    checkFieldName(label, field, prefix, columns, problems)
    const type = fieldType(field)
    checkFieldKind(label, field, type, problems)
    type.validate?.(field, { label, problems, collections: bySlug })
    const nested = type.nested?.(field)
    if (nested?.table === 'same') checkFields(check, bySlug, nested.fields, [...path, field.name], [...prefix, field.name], columns)
    else if (nested) checkFields(check, bySlug, nested.fields, [...path, field.name], [], new Set())
  }
}

/** A top-level field named by `titleField` or `slugField`: it exists, and its type allows that use. */
function checkTopField(check: Check, name: string | undefined, what: string, allowed: (type: SharedFieldType) => boolean | undefined): FieldDescriptor | undefined {
  if (name === undefined) return undefined
  const field = check.top.get(name)
  if (!field) check.problems.push(`${check.where}: ${what} "${name}" is not a top-level field`)
  else if (!allowed(fieldType(field))) check.problems.push(`${check.where}: ${what} "${name}" must be a text or slug field`)
  return field
}

/** `titleField` and `slugField` (which should be unique). */
function checkNamedFields(check: Check): void {
  const { collection, where, problems } = check
  checkTopField(check, collection.titleField, 'titleField', type => type.title)
  const slugField = checkTopField(check, collection.slugField, 'slugField', type => type.slugSource)
  if (slugField && !slugField.unique) problems.push(`${where}: slugField "${slugField.name}" should be unique`)
}

/** The admin's list columns (top-level fields and the entry's own dates and status) and its sidebar section. */
function checkAdminOptions(check: Check): void {
  const listable = new Set([...check.top.keys(), 'status', 'createdAt', 'updatedAt', 'publishedAt'])
  for (const name of check.collection.admin?.listColumns ?? []) {
    if (!listable.has(name)) check.problems.push(`${check.where}: listColumns references unknown field "${name}"`)
  }
  const section: string | undefined = check.collection.admin?.section
  if (section !== undefined && !(NAV_SECTIONS as readonly string[]).includes(section)) {
    check.problems.push(`${check.where}: admin.section "${section}" is not one of the sidebar's sections (${NAV_SECTIONS.join(', ')})`)
  }
  // The Inbox lists what waits, each screen with its count; a collection has no count to show there.
  if (section === 'inbox') check.problems.push(`${check.where}: admin.section "inbox" is one row, of what waits in the inbox sources: a collection is not listed there`)
}

/** Indexes and their partial `where`: top-level scalar fields, and values of text, number or on/off. */
function checkIndexes(check: Check): void {
  const { collection, where, top, problems } = check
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
}

/** The public API's fields are top-level fields. */
function checkPublicApi(check: Check): void {
  const { collection, where, top, problems } = check
  if (!collection.publicApi) return
  for (const name of collection.publicApi.fields ?? []) {
    if (!top.has(name)) problems.push(`${where}: publicApi.fields references unknown field "${name}"`)
  }
}

/** Item pages, item templates (decision 0012) and linkable: what each needs of the collection. */
function checkPages(check: Check): void {
  const { collection, where, top, problems } = check
  if (collection.itemPages && (!collection.slugField || !collection.publicApi || collection.singleton)) {
    problems.push(`${where}: itemPages needs a slugField and publicApi, and no singleton`)
  }
  // Item templates (decision 0012): the collection's own top-level fields, a text and a slug.
  if (collection.templates) {
    const { collection: forField, path } = collection.templates
    if (top.get(forField)?.kind !== 'text') problems.push(`${where}: templates.collection "${forField}" must be a top-level text field`)
    if (top.get(path)?.kind !== 'slug') problems.push(`${where}: templates.path "${path}" must be a top-level slug field`)
  }
  if (collection.linkable && (!collection.publicApi || collection.singleton)) problems.push(`${where}: linkable needs publicApi, and no singleton`)
}

/** `access` names roles that can hold grants and verbs that exist: one that does not would only fail once the permissions are registered, with the old ones already gone. */
function checkAccess(check: Check): void {
  const { collection, where, problems } = check
  for (const [role, verbs] of Object.entries(collection.access ?? {})) {
    if (role !== 'editor' && role !== 'ai') problems.push(`${where}: access names the role "${role}", which cannot be granted collections`)
    for (const verb of verbs ?? []) {
      if (!(COLLECTION_VERBS as readonly string[]).includes(verb)) problems.push(`${where}: access.${role} names the verb "${verb}", which is not one of ${COLLECTION_VERBS.join(', ')}`)
    }
  }
}

/** The `ai` option: writes need drafts, and both need the grants in `access.ai`. */
function checkAi(check: Check): void {
  const { collection, where, problems } = check
  if (collection.ai && collection.ai.write && collection.drafts === false) {
    problems.push(`${where}: ai.write requires drafts (AI only ever writes drafts)`)
  }
  if (collection.ai) {
    const granted = new Set<string>(collection.access?.ai ?? [])
    const needed = [...(collection.ai.read ? ['read'] : []), ...(collection.ai.write ? ['create', 'update'] : [])]
    const missing = needed.filter(verb => !granted.has(verb))
    if (missing.length) problems.push(`${where}: the ai option needs access.ai to grant ${missing.join(', ')}`)
  }
}

/** A table and its child tables take their names: unique across the whole model, and not a core table. */
function claimTable(check: Check, tableOwners: Map<string, string>, table: TablePlan): void {
  const owner = tableOwners.get(table.name)
  if (owner) check.problems.push(`${check.where}: table "${table.name}" clashes with collection "${owner}"`)
  else if (CORE_TABLES.has(table.name)) check.problems.push(`${check.where}: table "${table.name}" clashes with a core table`)
  tableOwners.set(table.name, check.collection.slug)
  for (const child of table.children) claimTable(check, tableOwners, child)
}

/** Table names: unique across the whole model (a child table may not shadow another collection's table). */
function claimTables(check: Check, tableOwners: Map<string, string>): void {
  try {
    const plan = planCollection(check.collection)
    claimTable(check, tableOwners, plan.main)
    if (plan.versions) claimTable(check, tableOwners, plan.versions)
  } catch (error) {
    check.problems.push((error as Error).message)
  }
}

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
 * - `search` takes a weight only on a field that holds text (decision 0008 point 12).
 * - `required` is refused on groups and toggles (it would do nothing); `defaultValue` must pass the field's schema.
 * - `access` names only the roles and verbs that exist.
 * - The `ai` option needs the matching grants in `access.ai` (read; create and update for `ai.write`): without them
 *   the ai role has no permission on the collection, and the MCP tools refuse it whatever the option says.
 */
export function validateCollections(collections: readonly CollectionConfig[]): void {
  const problems: string[] = []
  const bySlug = checkSlugs(collections, problems)
  const tableOwners = new Map<string, string>()

  for (const collection of collections) {
    const check: Check = { collection, where: `Collection "${collection.slug}"`, top: new Map(collection.fields.map(field => [field.name, field])), problems }
    checkFields(check, bySlug, collection.fields, [], [], new Set())
    checkNamedFields(check)
    checkAdminOptions(check)
    checkIndexes(check)
    checkPublicApi(check)
    checkPages(check)
    checkAccess(check)
    checkAi(check)
    claimTables(check, tableOwners)
  }

  if (problems.length) throw new Error(`Invalid content model:\n${problems.map(problem => `- ${problem}`).join('\n')}`)
}

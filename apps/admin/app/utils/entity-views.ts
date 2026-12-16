import { FIELD_TYPES } from '@shadestack/core/fields'
import { isRegistered, registerModulePermissions } from '@shadestack/core/permissions'
import type { EntityDescriptor, EntityListColumn, EntityListFilter, FieldDescriptor } from '@shadestack/core/schema'

/*
 * The pure parts of the generated admin views (RS5e: EntityList, EntityForm), kept apart from the components so the
 * admin's tests run them in Node: the list's cell text (the field kind's own list cell), the `where` of the list's
 * filters and the list's query string. The components add the phone line (`wideOnly`/`phoneLine`), the pager and the
 * Sheet layout (`ListDetail`) around them.
 */

/** A field with nested fields (a group), as the descriptor's fields carry them. */
interface WithNestedFields {
  fields?: readonly FieldDescriptor[]
}

/**
 * Declares the descriptor's permission actions client-side, so `useCan` knows them (the API enforces them anyway).
 * Declared as the module's permissions (owner kind "module", on unless switched off), not registered as a package's,
 * which the installed-module switch would refuse as off. Once per actions set: the second declaration is refused.
 */
export function registerEntityPermissions(descriptor: EntityDescriptor): void {
  const missing = Object.values(descriptor.permissions).filter(name => !isRegistered(name))
  if (missing.length) {
    registerModulePermissions([{
      module: descriptor.module,
      namespaces: [descriptor.module],
      actions: Object.fromEntries(missing.map(name => [name, []])) as never
    }])
  }
}

/** The fields of a descriptor, by dotted path (`seo.heading`), groups flattened as the descriptor's columns are. */
export function fieldsByPath(descriptor: Pick<EntityDescriptor, 'fields'>): Map<string, FieldDescriptor> {
  const byPath = new Map<string, FieldDescriptor>()
  const walk = (fields: readonly FieldDescriptor[], prefix: string[]) => {
    for (const field of fields) {
      byPath.set([...prefix, field.name].join('.'), field)
      const nested = (field as WithNestedFields).fields
      if (nested) walk(nested, [...prefix, field.name])
    }
  }
  walk(descriptor.fields, [])
  return byPath
}

/**
 * The text of one list cell: the field kind's own list cell (`FIELD_TYPES[kind].cell`), which knows how its values read
 * (a toggle as Yes/No, a select as its choice's label, …); a kind without one shows the value as text.
 */
export function entityCellText(column: EntityListColumn, field: FieldDescriptor | undefined, value: unknown, t: (key: string, values?: Record<string, unknown> | number) => string, locale?: string): string {
  const cell = FIELD_TYPES[column.kind]?.cell
  if (cell) return cell(field as never, value, t, locale)
  if (value === null || value === undefined) return ''
  return String(value)
}

/**
 * The `where` of the list's filters from their inputs, by field path: a text filter matches a substring
 * (`contains`), a select or toggle one its exact value (`eq`). Empty inputs (empty text, the "all" choice) are left out.
 */
export function entityWhereOf(inputs: Record<string, unknown>, filters: readonly EntityListFilter[]): Record<string, Record<string, unknown>> {
  const where: Record<string, Record<string, unknown>> = {}
  for (const filter of filters) {
    const value = inputs[filter.path]
    if (value === undefined || value === '' || value === null) continue
    if (filter.type === 'text' && filter.options) where[filter.path] = { eq: value }
    else if (filter.type === 'text') where[filter.path] = { contains: value }
    else where[filter.path] = { eq: value }
  }
  return where
}

export interface EntityQuery {
  search?: string
  where?: Record<string, Record<string, unknown>>
  sort?: string
  /** The keyset cursor of the page before, absent on the first. */
  after?: string
  limit?: number
}

/**
 * The list endpoint's query string from the screen's state: `where` as JSON, the empty parts left out (the route's
 * schema defaults them).
 */
export function entityQueryOf(query: EntityQuery): Record<string, string> {
  const out: Record<string, string> = {}
  if (query.search) out.search = query.search
  if (query.where && Object.keys(query.where).length) out.where = JSON.stringify(query.where)
  if (query.sort) out.sort = query.sort
  if (query.after) out.after = query.after
  if (query.limit !== undefined) out.limit = String(query.limit)
  return out
}

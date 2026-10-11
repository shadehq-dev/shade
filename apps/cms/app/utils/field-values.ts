import type { FieldDescriptor } from '@shadecms/shade/schema'

/**
 * The value a newly added item starts with for one field. Text-like fields start as `''` (block props use plain
 * strings); fields without a sensible empty value start as `null`, lists as `[]`, toggles as `false`.
 */
export function emptyValue(field: FieldDescriptor): unknown {
  if (field.defaultValue !== undefined) return structuredClone(field.defaultValue)
  switch (field.kind) {
    case 'text':
    case 'textarea':
    case 'slug':
      return ''
    case 'toggle':
      return false
    case 'repeater':
    case 'blocks':
      return []
    case 'relation':
      return field.many ? [] : null
    case 'group':
      return emptyItem(field.fields)
    default:
      return null
  }
}

/** An object with every field's empty value (a new repeater item). */
export function emptyItem(fields: readonly FieldDescriptor[]): Record<string, unknown> {
  return Object.fromEntries(fields.map(field => [field.name, emptyValue(field)]))
}

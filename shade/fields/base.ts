/** What every field descriptor has, whatever its kind. */
export interface BaseField<Name extends string = string> {
  /** Prop/field key, camelCase. In collections it also names the column (snake_case). */
  name: Name
  label: string
  /** Help text under the input. */
  help?: string
  /**
   * Plugin settings: the heading this field is shown under (a translation key or plain text), in the order the
   * sections first appear; fields without one come first. Presentation only: the values stay flat (UI review 5e).
   */
  section?: string
  required?: boolean
  /**
   * Hidden unless another field equals a value, e.g. `{ field: 'variant', equals: 'split' }`, or one of several
   * (`{ field: 'type', in: ['select', 'radio'] }`).
   */
  showIf?: { field: string, equals: unknown } | { field: string, in: readonly unknown[] }
  /** Collections: value for new entries (must pass the field's validation). */
  defaultValue?: unknown
  /** Collections: create a database index on this column (filtering/sorting). Scalars only. */
  index?: boolean
  /** Collections: unique constraint (implies an index). Scalars only. */
  unique?: boolean
  /**
   * Text per language (decision 0005). Defaults to the field type's choice (text, rich text and slugs: yes);
   * only types that can store text per language accept `true`.
   */
  translatable?: boolean
  /**
   * Collections: this field's part in search (decision 0005 point 12). A weight, `A` (the highest) to `D`, or `false` for none.
   * Without it a field counts as its kind says: the title `A`, text and slug `B`, textarea and rich text `C`, the rest
   * not at all. Only fields that hold text take a weight; `false` on a group or a repeater leaves everything inside it out.
   */
  search?: SearchWeight | false
}

/** How much a match in a field counts in search ranking: `A` the most. */
export type SearchWeight = 'A' | 'B' | 'C' | 'D'
/** The weights, best first. */
export const SEARCH_WEIGHTS: readonly SearchWeight[] = ['A', 'B', 'C', 'D']

/**
 * Whether a field is shown next to its sibling values: `showIf` compares one sibling. Used by entry forms, groups and
 * repeater items alike.
 */
export function fieldShown(field: Pick<BaseField, 'showIf'>, siblings: Record<string, unknown> | null | undefined, variant?: string): boolean {
  if (!field.showIf) return true
  const current = field.showIf.field === 'variant' && variant !== undefined ? variant : siblings?.[field.showIf.field]
  return 'in' in field.showIf ? field.showIf.in.includes(current) : current === field.showIf.equals
}

/**
 * A required value that is missing when publishing: a refinement's message with its key (decision 0004 point 19), for
 * `.refine(isPresent, REQUIRED)`.
 */
export const REQUIRED = { message: 'Required', params: { key: 'common.errors.required' } }

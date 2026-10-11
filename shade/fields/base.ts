/** What every field descriptor has, whatever its kind. */
export interface BaseField<Name extends string = string> {
  /** Prop/field key, camelCase. In collections it also names the column (snake_case). */
  name: Name
  label: string
  /** Help text under the input. */
  help?: string
  required?: boolean
  /** Hidden unless another field equals a value, e.g. `{ field: 'variant', equals: 'split' }`. */
  showIf?: { field: string, equals: unknown }
  /** Collections: value for new entries (must pass the field's validation). */
  defaultValue?: unknown
  /** Collections: create a database index on this column (filtering/sorting). Scalars only. */
  index?: boolean
  /** Collections: unique constraint (implies an index). Scalars only. */
  unique?: boolean
  /**
   * Text per language (decision 0015). Defaults to the field type's choice (text, rich text and slugs: yes);
   * only types that can store text per language accept `true`.
   */
  translatable?: boolean
}

/** Message of a required value that is missing when publishing. */
export const REQUIRED = 'Required'

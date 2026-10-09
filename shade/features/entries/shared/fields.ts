/**
 * Field descriptors: how the admin renders a form (block props, collection entries) and, for collections,
 * how values are stored (see docs/collections.md). Validation comes from Zod schemas — the block's props
 * schema, or the one built from a collection's fields. Plain data (no functions) so definitions serialize.
 */

export const FIELD_KINDS = [
  'text',
  'textarea',
  'email',
  'url',
  'slug',
  'number',
  'toggle',
  'date',
  'select',
  'richtext',
  'link',
  'image',
  'file',
  'relation',
  'group',
  'repeater',
  'blocks'
] as const
export type FieldKind = (typeof FIELD_KINDS)[number]

interface BaseField<Name extends string = string> {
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
}

export interface TextField<N extends string = string> extends BaseField<N> {
  kind: 'text'
  placeholder?: string
  maxLength?: number
}

export interface TextareaField<N extends string = string> extends BaseField<N> {
  kind: 'textarea'
  placeholder?: string
  maxLength?: number
  rows?: number
}

export interface EmailField<N extends string = string> extends BaseField<N> {
  kind: 'email'
}

export interface UrlField<N extends string = string> extends BaseField<N> {
  kind: 'url'
  /** Also accept site-relative paths (`/about`). Default false. */
  allowRelative?: boolean
}

export interface SlugField<N extends string = string> extends BaseField<N> {
  kind: 'slug'
  /** Field the admin derives the slug from until it is edited by hand, e.g. `title`. */
  from?: string
}

export interface NumberField<N extends string = string> extends BaseField<N> {
  kind: 'number'
  min?: number
  max?: number
  step?: number
  /** Collections: `integer` column (default) or `numeric` with this many decimals (money: use integer cents). */
  decimals?: number
}

export interface ToggleField<N extends string = string> extends BaseField<N> {
  kind: 'toggle'
}

export interface DateField<N extends string = string> extends BaseField<N> {
  kind: 'date'
  /** Date and time (`timestamptz`) or date only (`date`). Default false. */
  time?: boolean
}

export interface SelectOption<V extends string = string> {
  label: string
  value: V
}

export interface SelectField<N extends string = string> extends BaseField<N> {
  kind: 'select'
  options: readonly SelectOption[]
}

export type RichTextFeature = 'bold' | 'italic' | 'underline' | 'link' | 'heading' | 'bulletList' | 'orderedList' | 'blockquote' | 'code'

export interface RichTextField<N extends string = string> extends BaseField<N> {
  kind: 'richtext'
  /** Toolbar features enabled for this field. Defaults to bold, italic, link, lists. */
  features?: readonly RichTextFeature[]
}

export interface LinkField<N extends string = string> extends BaseField<N> {
  kind: 'link'
  /** Restrict to internal pages or external URLs. Default both. */
  allow?: readonly ('page' | 'url')[]
}

export interface ImageField<N extends string = string> extends BaseField<N> {
  kind: 'image'
  /** Hint for the cropper/preview, e.g. `16/9`. */
  aspectRatio?: string
}

export interface FileField<N extends string = string> extends BaseField<N> {
  kind: 'file'
  /** Allowed mime types or families, e.g. `['application/pdf']`. */
  accept?: readonly string[]
}

export interface RelationField<N extends string = string> extends BaseField<N> {
  kind: 'relation'
  /** Slug of the related collection. */
  to: string
  /** Many-to-many (join table) instead of a single foreign key. */
  many?: boolean
}

export interface GroupField<N extends string = string> extends BaseField<N> {
  kind: 'group'
  /** Nested fields, stored as prefixed columns (`<group>_<field>`). */
  fields: readonly FieldDescriptor[]
}

export interface RepeaterField<N extends string = string> extends BaseField<N> {
  kind: 'repeater'
  /** Fields of one item. In collections each item is a row in a child table. */
  fields: readonly FieldDescriptor[]
  min?: number
  max?: number
  /** Name of the item field used as the collapsed item's title in the editor. */
  itemLabel?: string
  /** Button text, e.g. "Add question". */
  addLabel?: string
}

export interface BlocksField<N extends string = string> extends BaseField<N> {
  kind: 'blocks'
  /** Block types allowed at the top level of this field. Default: every registered type. */
  allowed?: readonly string[]
}

export type FieldDescriptor<N extends string = string>
  = | TextField<N>
    | TextareaField<N>
    | EmailField<N>
    | UrlField<N>
    | SlugField<N>
    | NumberField<N>
    | ToggleField<N>
    | DateField<N>
    | SelectField<N>
    | RichTextField<N>
    | LinkField<N>
    | ImageField<N>
    | FileField<N>
    | RelationField<N>
    | GroupField<N>
    | RepeaterField<N>
    | BlocksField<N>

/** Narrow a descriptor by kind: `FieldOf<'select'>` is `SelectField`. */
export type FieldOf<K extends FieldKind> = Extract<FieldDescriptor, { kind: K }>

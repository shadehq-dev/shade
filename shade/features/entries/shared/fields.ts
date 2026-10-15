/**
 * Field descriptors: how the admin renders a form (block props, collection entries) and, for collections,
 * how values are stored (see shade-docs: content/3.developers/2.collections.md). Validation comes from Zod schemas — the block's props
 * schema, or the one built from a collection's fields. Plain data (no functions) so definitions serialize.
 */

import type { TextField } from '../../../fields/text/shared'
import type { TextareaField } from '../../../fields/textarea/shared'
import type { EmailField } from '../../../fields/email/shared'
import type { UrlField } from '../../../fields/url/shared'
import type { SlugField } from '../../../fields/slug/shared'
import type { NumberField } from '../../../fields/number/shared'
import type { ToggleField } from '../../../fields/toggle/shared'
import type { DateField } from '../../../fields/date/shared'
import type { SelectField, SelectOption } from '../../../fields/select/shared'
import type { RichTextField, RichTextFeature } from '../../../fields/richtext/shared'
import type { LinkField } from '../../../fields/link/shared'
import type { ImageField } from '../../../fields/image/shared'
import type { FileField } from '../../../fields/file/shared'
import type { RelationField } from '../../../fields/relation/shared'
import type { GroupField } from '../../../fields/group/shared'
import type { RepeaterField } from '../../../fields/repeater/shared'
import type { BlocksField } from '../../../fields/blocks/shared'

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

// Each field type's descriptor lives in its folder (shade/fields/<kind>/shared.ts); re-exported here with the union.
export type { BaseField } from '../../../fields/base'
export { fieldShown } from '../../../fields/base'
export type { TextField, TextareaField, EmailField, UrlField, SlugField, NumberField, ToggleField, DateField, SelectField, RichTextField, LinkField, ImageField, FileField, RelationField, GroupField, RepeaterField, BlocksField, SelectOption, RichTextFeature }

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

/**
 * Field descriptors: how the admin renders a form (collection entries, plugin settings) and, for collections,
 * how values are stored (see shade-docs: content/4.developers/2.collections.md). Validation comes from Zod schemas — the block's props
 * schema, or the one built from a collection's fields. Plain data (no functions) so definitions serialize.
 */

import type { TextField } from './text/shared'
import type { TextareaField } from './textarea/shared'
import type { EmailField } from './email/shared'
import type { EmailsField } from './emails/shared'
import type { UrlField } from './url/shared'
import type { SlugField } from './slug/shared'
import type { NumberField } from './number/shared'
import type { ToggleField } from './toggle/shared'
import type { DateField } from './date/shared'
import type { SelectField, SelectOption } from './select/shared'
import type { RichTextField, RichTextFeature } from './richtext/shared'
import type { LinkField } from './link/shared'
import type { ImageField } from './image/shared'
import type { FileField } from './file/shared'
import type { RelationField } from './relation/shared'
import type { GroupField } from './group/shared'
import type { RepeaterField } from './repeater/shared'
import type { TreeField } from './tree/shared'
import type { JsonField } from './json/shared'

export const FIELD_KINDS = [
  'text',
  'textarea',
  'email',
  'emails',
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
  'tree',
  'json'
] as const
export type FieldKind = (typeof FIELD_KINDS)[number]

// Each field type's descriptor lives in its folder (shade/fields/<kind>/shared.ts); re-exported here with the union.
export type { BaseField } from './base'
export { fieldShown } from './base'
export type { TextField, TextareaField, EmailField, EmailsField, UrlField, SlugField, NumberField, ToggleField, DateField, SelectField, RichTextField, LinkField, ImageField, FileField, RelationField, GroupField, RepeaterField, TreeField, JsonField, SelectOption, RichTextFeature }

export type FieldDescriptor<N extends string = string>
  = | TextField<N>
    | TextareaField<N>
    | EmailField<N>
    | EmailsField<N>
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
    | TreeField<N>
    | JsonField<N>

/** Narrow a descriptor by kind: `FieldOf<'select'>` is `SelectField`. */
export type FieldOf<K extends FieldKind> = Extract<FieldDescriptor, { kind: K }>

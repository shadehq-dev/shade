/**
 * Field descriptors: how the admin renders a form (collection entries, plugin settings) and, for collections,
 * how values are stored (see shade-docs: content/4.developers/2.collections.md). Validation comes from Zod schemas — the block's props
 * schema, or the one built from a collection's fields. Plain data (no functions) so definitions serialize.
 */

import type { TextField } from './text/shared.ts'
import type { TextareaField } from './textarea/shared.ts'
import type { EmailField } from './email/shared.ts'
import type { EmailsField } from './emails/shared.ts'
import type { UrlField } from './url/shared.ts'
import type { SlugField } from './slug/shared.ts'
import type { NumberField } from './number/shared.ts'
import type { MoneyField } from './money/shared.ts'
import type { ToggleField } from './toggle/shared.ts'
import type { DateField } from './date/shared.ts'
import type { SelectField, SelectOption } from './select/shared.ts'
import type { RichTextField, RichTextFeature } from './richtext/shared.ts'
import type { LinkField } from './link/shared.ts'
import type { ImageField } from './image/shared.ts'
import type { FileField } from './file/shared.ts'
import type { RelationField } from './relation/shared.ts'
import type { GroupField } from './group/shared.ts'
import type { RepeaterField } from './repeater/shared.ts'
import type { JsonField, JsonValueType } from './json/shared.ts'

export const FIELD_KINDS = [
  'text',
  'textarea',
  'email',
  'emails',
  'url',
  'slug',
  'number',
  'money',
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
  'json'
] as const
export type FieldKind = (typeof FIELD_KINDS)[number]

// Each field type's descriptor lives in its folder (shade/fields/<kind>/shared.ts); re-exported here with the union.
export type { BaseField, SearchWeight } from './base.ts'
export { fieldShown, SEARCH_WEIGHTS } from './base.ts'
export type { TextField, TextareaField, EmailField, EmailsField, UrlField, SlugField, NumberField, MoneyField, ToggleField, DateField, SelectField, RichTextField, LinkField, ImageField, FileField, RelationField, GroupField, RepeaterField, JsonField, JsonValueType, SelectOption, RichTextFeature }

export type FieldDescriptor<N extends string = string>
  = | TextField<N>
    | TextareaField<N>
    | EmailField<N>
    | EmailsField<N>
    | UrlField<N>
    | SlugField<N>
    | NumberField<N>
    | MoneyField<N>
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
    | JsonField<N>

/** Narrow a descriptor by kind: `FieldOf<'select'>` is `SelectField`. */
export type FieldOf<K extends FieldKind> = Extract<FieldDescriptor, { kind: K }>

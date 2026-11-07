import type { FieldDescriptor, FieldKind, FieldOf } from './descriptor'
import { dateField } from './date/shared'
import { emailField } from './email/shared'
import { emailsField } from './emails/shared'
import { fileField } from './file/shared'
import { groupField } from './group/shared'
import { jsonField } from './json/shared'
import { imageField } from './image/shared'
import { linkField } from './link/shared'
import { numberField } from './number/shared'
import { relationField } from './relation/shared'
import { repeaterField } from './repeater/shared'
import { richtextField } from './richtext/shared'
import { selectField } from './select/shared'
import { slugField } from './slug/shared'
import { textField } from './text/shared'
import { textareaField } from './textarea/shared'
import { toggleField } from './toggle/shared'
import { treeField } from './tree/shared'
import type { SharedFieldType } from './types'
import { urlField } from './url/shared'

/** Every field type's browser-safe part, by kind. Adding a field type: a folder, plus one line here and in server.ts. */
export const FIELD_TYPES: { readonly [K in FieldKind]: SharedFieldType<FieldOf<K>> } = {
  text: textField,
  textarea: textareaField,
  email: emailField,
  emails: emailsField,
  url: urlField,
  slug: slugField,
  number: numberField,
  toggle: toggleField,
  date: dateField,
  select: selectField,
  richtext: richtextField,
  link: linkField,
  image: imageField,
  file: fileField,
  relation: relationField,
  group: groupField,
  repeater: repeaterField,
  tree: treeField,
  json: jsonField
}

/** The type of `field`, without narrowing (the engine treats every field alike). */
export function fieldType(field: FieldDescriptor): SharedFieldType {
  return FIELD_TYPES[field.kind] as unknown as SharedFieldType
}

/** Whether `field` stores its value per language: its own `translatable`, else its type's default. */
export function isTranslatable(field: FieldDescriptor): boolean {
  return field.translatable ?? fieldType(field).translatable ?? false
}

/** True when `fields` (or the members of their groups and repeaters) hold translatable text. */
export function hasTranslatable(fields: readonly FieldDescriptor[]): boolean {
  return fields.some(field => holdsTranslatable(field))
}

/** True when `field` is translatable, or is a group or repeater with translatable members. */
export function holdsTranslatable(field: FieldDescriptor): boolean {
  const nested = fieldType(field).nested?.(field)
  return nested ? hasTranslatable(nested.fields) : isTranslatable(field)
}

/** The value a new item starts with: the field's `defaultValue` (copied), else its type's empty value. */
export function emptyValue(field: FieldDescriptor): unknown {
  if (field.defaultValue !== undefined) return structuredClone(field.defaultValue)
  return fieldType(field).emptyValue(field, emptyItem)
}

/** An object with every field's empty value (a new repeater item, a new group). */
export function emptyItem(fields: readonly FieldDescriptor[]): Record<string, unknown> {
  return Object.fromEntries(fields.map(field => [field.name, emptyValue(field)]))
}

export type { SharedFieldType } from './types'

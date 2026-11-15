import type { FieldDescriptor, FieldKind, FieldOf } from './descriptor.ts'
import { dateField } from './date/shared.ts'
import { emailField } from './email/shared.ts'
import { emailsField } from './emails/shared.ts'
import { fileField } from './file/shared.ts'
import { groupField } from './group/shared.ts'
import { jsonField } from './json/shared.ts'
import { imageField } from './image/shared.ts'
import { linkField } from './link/shared.ts'
import { numberField } from './number/shared.ts'
import { moneyField } from './money/shared.ts'
import { relationField } from './relation/shared.ts'
import { repeaterField } from './repeater/shared.ts'
import { richtextField } from './richtext/shared.ts'
import { selectField } from './select/shared.ts'
import { slugField } from './slug/shared.ts'
import { textField } from './text/shared.ts'
import { textareaField } from './textarea/shared.ts'
import { toggleField } from './toggle/shared.ts'
import type { SharedFieldType } from './types.ts'
import { urlField } from './url/shared.ts'

/** Every field type's browser-safe part, by kind. Adding a field type: a folder, plus one line here and in server.ts. */
export const FIELD_TYPES: { readonly [K in FieldKind]: SharedFieldType<FieldOf<K>> } = {
  text: textField,
  textarea: textareaField,
  email: emailField,
  emails: emailsField,
  url: urlField,
  slug: slugField,
  number: numberField,
  money: moneyField,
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
  json: jsonField
}

/** The type of `field`, without narrowing (the engine treats every field alike). */
export function fieldType(field: FieldDescriptor): SharedFieldType {
  // Kept: the entry is the one for field's own kind, but TypeScript can't relate `field.kind` to the mapped type's entry.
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

export type { SharedFieldType } from './types.ts'

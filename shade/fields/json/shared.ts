import * as z from 'zod'
import type { FieldDescriptor } from '../descriptor.ts'
import type { BaseField } from '../base.ts'
import type { SharedFieldType } from '../types.ts'

/**
 * A JSON value that a plugin checks (decision 0008): the plugin that registers the check named by `check` (its
 * manifest's `fieldChecks`) decides what the value may be, normalises it and gives the empty one; core stores what the
 * check gives back, in one jsonb column, and finds the links and media inside it. The value is one, never stored per
 * language. Collections only: settings and data source parameters are never checked by a plugin, so they may not hold
 * one.
 */
export interface JsonField<N extends string = string, V = unknown> extends BaseField<N> {
  kind: 'json'
  /** The check that decides the value: `<plugin>:<name>`, a name in that plugin's `fieldChecks`. */
  check: string
  /**
   * The value's TypeScript type, for the generated tables (`shade-plugin collections`): the type's `name` and the
   * module it is imported from (`{ name: 'Layout', from: '../shared/layout' }`, as seen from the generated file in
   * `server/`). Made with `jsonValueType<Layout>(name, from)`, it types the entry's data too (`EntryData`). Absent:
   * `unknown`.
   */
  valueType?: JsonValueType<V>
}

declare const jsonValue: unique symbol

/**
 * A json field's value type: the type's name and the module it comes from, for the generated tables, and the type
 * itself (`V`, never stored) for `EntryData`.
 */
export interface JsonValueType<V = unknown> {
  name: string
  from: string
  readonly [jsonValue]?: V
}

/**
 * A json field's `valueType` that types its value as `V` as well: `jsonValueType<Layout>('Layout', '../shared/layout')`
 * (`from` as seen from the plugin's `server/`, where `shade-plugin collections` writes the tables).
 * Plain data, like every field descriptor.
 */
export function jsonValueType<V>(name: string, from: string): JsonValueType<V> {
  return { name, from }
}

/** `<plugin>:<name>`: a plugin's name, then a check's camelCase name. */
export const FIELD_CHECK_NAME = /^[a-z][a-z0-9-]*:[a-z][a-zA-Z0-9]*$/
const TYPE_NAME = /^[A-Z][A-Za-z0-9]*$/
const MODULE = /^[@./a-zA-Z0-9_-][./a-zA-Z0-9_@-]*$/

export const jsonField: SharedFieldType<JsonField> = {
  kind: 'json',
  component: 'FieldJson',
  // Any value as it arrives: its check decides on save (`features/entries/server/field-checks.ts`); none is null, which
  // the check's empty value replaces.
  schema: () => ({ value: z.unknown() }),
  plan: (field, { name, fieldPath, column }) => column({ name, fieldPath, type: field.valueType ? { kind: 'jsonb', tsType: field.valueType.name, from: field.valueType.from } : { kind: 'jsonb', tsType: 'unknown' }, notNull: false }),
  validate: (field, { label, problems }) => {
    if (typeof field.check !== 'string' || !FIELD_CHECK_NAME.test(field.check)) problems.push(`${label}: check must name a plugin's field check, as <plugin>:<name>`)
    // Its check decides what is empty and what may be published; a default would skip it.
    if (field.required) problems.push(`${label}: required has no effect on a json field: its check refuses an empty value`)
    if (field.defaultValue !== undefined) problems.push(`${label}: a json field has no defaultValue: its check gives the empty value`)
    if (field.valueType && (!TYPE_NAME.test(field.valueType.name) || !MODULE.test(field.valueType.from))) problems.push(`${label}: valueType is { name, from }: a type's name and the module it comes from`)
  },
  emptyValue: () => null,
  cell: () => '…'
}

/** Whether `fields` (or the members of their groups and repeaters) hold a json field. */
export function holdsJson(fields: readonly FieldDescriptor[]): boolean {
  return fields.some(field => field.kind === 'json' || ((field.kind === 'group' || field.kind === 'repeater') && holdsJson(field.fields)))
}

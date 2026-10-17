import type { FieldDescriptor } from '../../../fields'
import { fieldType } from '../../../fields/shared'
import { Id } from '../../../platform/common'
import * as z from 'zod'
import type { CollectionConfig } from './define'
import type { InferFields } from './infer'

export type EntrySchemaMode
  /** Full validation for publishing: required fields must be present. */
  = | 'publish'
  /** Drafts may be incomplete: required becomes optional, formats are still checked. */
    | 'draft'
  /** Partial update: every field optional, provided values fully checked. */
    | 'patch'

/**
 * Builds the Zod schema that validates an entry's data — the runtime twin of `InferFields`.
 *
 * Per kind (each field type's `schema`, shade/fields/<kind>/shared.ts):
 * - text/textarea: string, trimmed, `maxLength`; email: `z.email()`; url: `z.url()` (http/https), or a relative
 *   path when `allowRelative`; slug: the `Slug` schema (`platform/common.ts`).
 * - number: `z.number()` with min/max; integer unless `decimals` (then at most that many decimals).
 *   toggle: boolean (default false, never null).
 * - date: ISO date (`z.iso.date()`) or datetime with offset when `time`.
 * - select: `z.enum(values)`. richtext: `RichTextValue`. link: `LinkValue`. image/file: `ImageValue`.
 * - relation: `Id`, or `z.array(Id)` (unique ids) when `many`. Existence is checked by the service.
 * - group: nested strict object. repeater: array of strict objects, `max` always, `min` when publishing.
 *   blocks: `BlockTree` (structure only; the service runs `validateBlockTree`, which needs the block registry).
 * - Not required → nullable (lists default to `[]`); `defaultValue` → `.default()`.
 * - Unknown keys → error (strict objects): never store fields that are not in the definition.
 *
 * Modes:
 * - `publish`: required fields must be present and non-empty (strings, lists, blocks); defaults fill the rest.
 * - `draft`: every field may be null or missing (defaults fill missing ones); formats are still checked.
 * - `patch`: like draft, but missing fields stay missing (no defaults), so only provided fields are changed.
 */
export function buildEntrySchema<F extends readonly FieldDescriptor[]>(
  collection: CollectionConfig<string, F>,
  mode: EntrySchemaMode
): z.ZodType<InferFields<F>> {
  return objectSchema(collection.fields, mode) as unknown as z.ZodType<InferFields<F>>
}

function objectSchema(fields: readonly FieldDescriptor[], mode: EntrySchemaMode, withId = false): z.ZodType {
  const shape: Record<string, z.ZodType> = {}
  for (const field of fields) shape[field.name] = fieldSchema(field, mode)
  if (withId) shape.id = Id.optional()
  return z.strictObject(shape)
}

/** One field's schema in a mode (the content model checks `defaultValue` with it). */
export function fieldSchema(field: FieldDescriptor, mode: EntrySchemaMode): z.ZodType {
  const required = mode === 'publish' && !!field.required
  const result = fieldType(field).schema(field, {
    mode,
    required,
    object: fields => objectSchema(fields, mode),
    item: fields => objectSchema(fields, mode, true),
    presence: (schema, fallback) => withPresence(schema, mode, fallback)
  })
  if ('complete' in result) return result.complete
  if (result.list) return withPresence(result.value, mode, field.defaultValue ?? [])
  if (required) return withPresence(result.value, mode, field.defaultValue)
  return withPresence(result.value.nullable(), mode, field.defaultValue ?? null)
}

/**
 * Missing values: `patch` leaves them missing; otherwise they take `fallback` (copied per parse, so defaults are
 * never shared between entries). The fallback is validated like a provided value (`prefault`), so a missing
 * required list still fails when publishing. Without a fallback a missing value is an error.
 */
function withPresence(schema: z.ZodType, mode: EntrySchemaMode, fallback: unknown): z.ZodType {
  if (mode === 'patch') return schema.optional()
  if (fallback === undefined) return schema
  return schema.prefault(() => structuredClone(fallback) as never)
}

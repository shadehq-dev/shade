import type { EntrySchemaMode, FieldDescriptor } from '../../../fields/index.ts'
import { fieldType } from '../../../fields/index.ts'
import { Id } from '../../../kernel/common.ts'
import * as z from 'zod'
import type { CollectionConfig } from './define.ts'
import type { InferFields } from './infer.ts'

// Field types validate in these modes (decision 0008); here for the engine's own callers.
export type { EntrySchemaMode }

/**
 * Builds the Zod schema that validates an entry's data — the runtime twin of `InferFields`.
 *
 * Per kind (each field type's `schema`, shade/fields/<kind>/shared.ts):
 * - text/textarea: string, trimmed, `maxLength`; email: `z.email()`; url: `z.url()` (http/https), or a relative
 *   path when `allowRelative`; slug: the `Slug` schema (`kernel/common.ts`).
 * - number: `z.number()` with min/max; integer unless `decimals` (then at most that many decimals).
 *   toggle: boolean (default false, never null).
 * - date: ISO date (`z.iso.date()`) or datetime with offset when `time`.
 * - select: `z.enum(values)`. richtext: `RichTextValue`. link: `LinkValue`. image/file: `ImageValue`.
 * - relation: `Id`, or `z.array(Id)` (unique ids) when `many`. Existence is checked by the service.
 * - group: nested strict object. repeater: array of strict objects, `max` always, `min` when publishing.
 * - Not required → nullable (lists default to `[]`); `defaultValue` → `.default()`.
 * - Unknown keys → error (strict objects): never store fields that are not in the definition.
 *
 * Modes:
 * - `publish`: required fields must be present and non-empty (strings, lists, trees); defaults fill the rest.
 * - `draft`: every field may be null or missing (defaults fill missing ones); formats are still checked.
 * - `patch`: like draft, but missing fields stay missing (no defaults), so only provided fields are changed.
 */
export function buildEntrySchema<F extends readonly FieldDescriptor[]>(
  collection: Pick<CollectionConfig<string, F>, 'fields'>,
  mode: EntrySchemaMode
): z.ZodType<InferFields<F>> {
  // Kept: the schema is built from the fields at run time, which zod's types can't follow to `InferFields`.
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

/** A related entry as `depth` gives it in the content API: its id, its collection and its published data. */
const PopulatedEntry = z.object({ id: Id, collection: z.string(), data: z.record(z.string(), z.unknown()) })

/**
 * The data of a published entry as the content API answers it (KA17, decision 0003 point 16), for the OpenAPI
 * document an instance gives a read token: only `publicApi.fields` (every field when it names none), as checked when
 * published. A relation is the related entry's id or, with `depth`, the entry itself (`{ id, collection, data }`);
 * one that is not published reads null.
 */
export function publishedDataSchema(collection: Pick<CollectionConfig, 'fields' | 'publicApi'>): z.ZodType {
  const shown = collection.publicApi && collection.publicApi.fields ? new Set<string>(collection.publicApi.fields) : null
  return publishedObject(collection.fields.filter(field => !shown || shown.has(field.name)), false)
}

function publishedObject(fields: readonly FieldDescriptor[], withId: boolean): z.ZodType {
  const shape: Record<string, z.ZodType> = {}
  for (const field of fields) shape[field.name] = publishedField(field)
  if (withId) shape.id = Id.optional()
  return z.strictObject(shape)
}

function publishedField(field: FieldDescriptor): z.ZodType {
  if (field.kind === 'relation') {
    const related = z.union([Id, PopulatedEntry])
    return field.many ? z.array(related) : related.nullable()
  }
  const result = fieldType(field).schema(field, {
    mode: 'publish',
    required: !!field.required,
    object: fields => publishedObject(fields, false),
    item: fields => publishedObject(fields, true),
    presence: (schema, fallback) => withPresence(schema, 'publish', fallback)
  })
  if ('complete' in result) return result.complete
  if (result.list || field.required) return result.value
  return result.value.nullable()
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

/**
 * Merges a patch over stored data (RS5b's patch): plain objects merge key by key, anything else — a list, a scalar, a
 * date — is replaced as it is sent. Used by the record entities' service and by `patchEntry`.
 */
export function mergePatch(stored: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...stored }
  for (const [key, value] of Object.entries(patch)) {
    const current = merged[key]
    merged[key] = isPlainObject(current) && isPlainObject(value) ? mergePatch(current, value) : value
  }
  return merged
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date)

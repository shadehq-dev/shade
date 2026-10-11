import { BlockTree } from '../../../blocks/types'
import type { FieldDescriptor } from './fields'
import { ImageValue, LinkValue, RichTextValue } from './values'
import { Id, Slug } from '../../../platform/common'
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

const REQUIRED = 'Required'
const RELATIVE_PATH = /^\/[^\s]*$/

/**
 * Builds the Zod schema that validates an entry's data — the runtime twin of `InferFields`.
 *
 * Per kind:
 * - text/textarea: string, trimmed, `maxLength`; email: `z.email()`; url: `z.url()` (http/https), or a relative
 *   path when `allowRelative`; slug: the `Slug` schema from @shadecms/schema.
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

function objectSchema(fields: readonly FieldDescriptor[], mode: EntrySchemaMode): z.ZodType {
  const shape: Record<string, z.ZodType> = {}
  for (const field of fields) shape[field.name] = fieldSchema(field, mode)
  return z.strictObject(shape)
}

function fieldSchema(field: FieldDescriptor, mode: EntrySchemaMode): z.ZodType {
  const enforceRequired = mode === 'publish' && !!field.required
  let schema: z.ZodType
  let list = false

  switch (field.kind) {
    case 'text':
    case 'textarea': {
      let s = z.string().trim()
      if (field.maxLength !== undefined) s = s.max(field.maxLength)
      if (enforceRequired) s = s.min(1, REQUIRED)
      schema = s
      break
    }
    case 'email':
      schema = z.email().max(254)
      break
    case 'url':
      schema = field.allowRelative
        ? z.union([z.url({ protocol: /^https?$/ }), z.string().regex(RELATIVE_PATH, 'Must be a URL or a path starting with /')])
        : z.url({ protocol: /^https?$/ })
      break
    case 'slug':
      schema = Slug
      break
    case 'number': {
      let n = z.number()
      if (!field.decimals) n = n.int()
      else n = n.refine(value => Number.isInteger(Math.round(value * 10 ** field.decimals! * 1e6) / 1e6), `At most ${field.decimals} decimals`)
      if (field.min !== undefined) n = n.min(field.min)
      if (field.max !== undefined) n = n.max(field.max)
      schema = n
      break
    }
    case 'toggle':
      // Never null: a toggle is false until switched on.
      return withPresence(z.boolean(), mode, typeof field.defaultValue === 'boolean' ? field.defaultValue : false)
    case 'date':
      schema = field.time ? z.iso.datetime({ offset: true }) : z.iso.date()
      break
    case 'select': {
      const values = field.options.map(option => option.value)
      schema = z.enum(values as [string, ...string[]])
      break
    }
    case 'richtext':
      schema = RichTextValue
      break
    case 'link':
      schema = LinkValue
      break
    case 'image':
    case 'file':
      schema = ImageValue.strict()
      break
    case 'relation':
      if (field.many) {
        let ids = z.array(Id).max(1000).refine(values => new Set(values).size === values.length, 'Duplicate ids')
        if (enforceRequired) ids = ids.refine(values => values.length > 0, REQUIRED)
        schema = ids
        list = true
      } else {
        schema = Id
      }
      break
    case 'group': {
      // A group is always an object; its members carry their own required-ness. A missing group is parsed as `{}`
      // (prefault), so its members' defaults apply and required members are still enforced when publishing.
      const group = objectSchema(field.fields, mode)
      return mode === 'patch' ? group.optional() : group.prefault({})
    }
    case 'repeater': {
      let items = z.array(objectSchema(field.fields, mode))
      if (field.max !== undefined) items = items.max(field.max)
      if (mode === 'publish' && field.min !== undefined) items = items.min(field.min)
      if (enforceRequired) items = items.min(Math.max(1, field.min ?? 1), REQUIRED)
      schema = items
      list = true
      break
    }
    case 'blocks': {
      let tree: z.ZodType = BlockTree
      if (enforceRequired) tree = BlockTree.min(1, REQUIRED)
      schema = tree
      list = true
      break
    }
  }

  if (list) return withPresence(schema, mode, field.defaultValue ?? [])
  if (enforceRequired) return withPresence(schema, mode, field.defaultValue)
  return withPresence(schema.nullable(), mode, field.defaultValue ?? null)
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

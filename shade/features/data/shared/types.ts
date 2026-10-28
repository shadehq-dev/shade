import type { TypeEnvironment } from '@shadestack/tree'
import type { FieldDescriptor } from '../../entries/shared'
import type { DataItem } from './sources'

/*
 * What a page's bindings may read (decision 0014, editor plan C4): an entry's fields, a data source's items and the
 * site, as the expressions' type checker sees them. The page's own entry (`entry.title`), each item of an Each
 * (`post.title`) and `site.name` are typed from these, so a binding is checked when the page is saved, and the editor
 * offers the same names.
 */

type ObjectType = NonNullable<TypeEnvironment['entry']>
type ExpressionType = ObjectType['fields'][string]

const scalar = (kind: 'text' | 'number' | 'boolean' | 'date' | 'url' | 'richtext' | 'link' | 'image'): ExpressionType => ({ kind })
const optional = (type: ExpressionType): ExpressionType => ({ kind: 'optional', type })

/**
 * The type a binding reads a field's published value as, or undefined for a field bindings don't read: files and
 * relations (their values are ids, not something to show), blocks and trees (content of their own). A field that may
 * be empty may be nothing; a toggle is always on or off, a group always there, a repeater always a list.
 */
export function fieldExpressionType(field: FieldDescriptor): ExpressionType | undefined {
  const maybe = (type: ExpressionType) => field.required ? type : optional(type)
  switch (field.kind) {
    case 'text':
    case 'textarea':
    case 'slug':
    case 'email':
    case 'select': return maybe(scalar('text'))
    case 'url': return maybe(scalar('url'))
    case 'number': return maybe(scalar('number'))
    case 'toggle': return scalar('boolean')
    case 'date': return maybe(scalar('date'))
    case 'richtext': return maybe(scalar('richtext'))
    case 'link': return maybe(scalar('link'))
    case 'image': return maybe(scalar('image'))
    case 'group': return fieldsExpressionType(field.fields)
    case 'repeater': return { kind: 'list', item: fieldsExpressionType(field.fields) }
    default: return undefined
  }
}

/** An entry's (or a source item's) fields as one object type: the fields bindings read (`fieldExpressionType`). */
export function fieldsExpressionType(fields: readonly FieldDescriptor[]): ObjectType {
  const typed: Record<string, ExpressionType> = {}
  for (const field of fields) {
    const type = fieldExpressionType(field)
    if (type) typed[field.name] = type
  }
  return { kind: 'object', fields: typed }
}

/**
 * A data source's item as bindings read it: its fields (`fieldsExpressionType`), its `id`, which tells it apart from
 * the others (an Each's key), and its own page's `path` when its collection has item pages. `id` and `path` win over
 * fields of those names. A frontend gives the renderer each item as `sourceItemValue` makes it.
 */
export function sourceItemType(fields: readonly FieldDescriptor[]): ObjectType {
  return { kind: 'object', fields: { ...fieldsExpressionType(fields).fields, id: scalar('text'), path: optional(scalar('url')) } }
}

/** A data source's item (`DataItem`) as `sourceItemType` types it, for the renderer's `sources`. */
export function sourceItemValue(item: Pick<DataItem, 'id' | 'data' | 'path'>): Record<string, unknown> {
  return { ...item.data, id: item.id, path: item.path ?? null }
}

/** The values of `data` bindings read (`fieldExpressionType`), for the renderer's `entry`: the rest is left out. */
export function bindableValues(fields: readonly FieldDescriptor[], data: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  for (const field of fields) {
    if (fieldExpressionType(field) && Object.hasOwn(data, field.name)) values[field.name] = data[field.name]
  }
  return values
}

/**
 * The site as bindings read it (`site.name`, `site.url`): its name in the page's language and its address. A
 * frontend gives the renderer these from the site's settings.
 */
export const SITE_EXPRESSION_TYPE: ObjectType = { kind: 'object', fields: { name: scalar('text'), url: scalar('url') } }

/**
 * The signed-in visitor as a server island's bindings read them (editor plan rule 2, C4b): whether someone is signed
 * in, and their name and email, nothing else of the account. The renderer adds `signedIn` (`visitorValue`); a
 * frontend's projection gives the rest (`visitorProjection` in `@shadestack/astro`).
 */
export const VISITOR_EXPRESSION_TYPE: ObjectType = {
  kind: 'object',
  fields: { signedIn: scalar('boolean'), name: optional(scalar('text')), email: optional(scalar('text')) }
}

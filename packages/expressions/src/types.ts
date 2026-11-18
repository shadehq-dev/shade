/*
 * The types an expression's values have, for the type checker (check.ts). They describe the data a page reads (an
 * entry's fields, the site's settings, the visitor's projection, a component's properties, an island's state, a loop's
 * items) closely enough that a text can't stand where a toggle is expected, and loose enough to stay JSON:
 *
 * - `text`, `number`, `boolean`; `date` (an ISO 8601 string: `2026-10-18` or `2026-10-18T09:30:00Z`);
 * - `money` (`{ amount, currency }`, SHADE's money type: minor units and an ISO 4217 code); `url` (a string, counted as text);
 * - `richtext`, `link`, `image`: values the renderer shows as they are (a rich text document, a link field's value, a
 *   media library image); their insides are not read by expressions;
 * - `null`: nothing; `optional`: a value that may be nothing (`visitor.phone`, `first(list)`);
 * - `list` of one item type; `object` with named fields; `source`: a data source whose items the renderer fetches
 *   (decision 0005), with its item type.
 */

export type ScalarKind = 'text' | 'number' | 'boolean' | 'date' | 'money' | 'url' | 'richtext' | 'link' | 'image' | 'null'

export type ExpressionType
  = | { kind: ScalarKind }
    | { kind: 'list', item: ExpressionType }
    | { kind: 'object', fields: Readonly<Record<string, ExpressionType>> }
    | { kind: 'source', item: ExpressionType }
    | { kind: 'optional', type: ExpressionType }

export type ObjectType = Extract<ExpressionType, { kind: 'object' }>
/** Every kind but `optional`, which wraps one of these. */
export type TypeKind = Exclude<ExpressionType['kind'], 'optional'>

/** Builders: `t.object({ title: t.text, price: t.money })`. */
export const t = {
  text: { kind: 'text' } as ExpressionType,
  number: { kind: 'number' } as ExpressionType,
  boolean: { kind: 'boolean' } as ExpressionType,
  date: { kind: 'date' } as ExpressionType,
  money: { kind: 'money' } as ExpressionType,
  url: { kind: 'url' } as ExpressionType,
  richtext: { kind: 'richtext' } as ExpressionType,
  link: { kind: 'link' } as ExpressionType,
  image: { kind: 'image' } as ExpressionType,
  null: { kind: 'null' } as ExpressionType,
  list: (item: ExpressionType): ExpressionType => ({ kind: 'list', item }),
  object: (fields: Record<string, ExpressionType>): ObjectType => ({ kind: 'object', fields }),
  source: (item: ExpressionType): ExpressionType => ({ kind: 'source', item }),
  optional: (type: ExpressionType): ExpressionType => optional(type)
}

/** `type` or nothing. Never nested, and nothing that may be nothing is just nothing. */
export function optional(type: ExpressionType): ExpressionType {
  return type.kind === 'optional' || type.kind === 'null' ? type : { kind: 'optional', type }
}

/** What `type` is when it is not nothing. */
export const required = (type: ExpressionType): ExpressionType => type.kind === 'optional' ? type.type : type

/** Whether a value of `type` may be nothing. */
export const mayBeEmpty = (type: ExpressionType): boolean => type.kind === 'optional' || type.kind === 'null'

/** Text and URLs are both strings: one stands where the other is expected. */
const textual = (kind: TypeKind) => kind === 'text' || kind === 'url'

/** Whether two types are the same, field by field. */
export function sameType(a: ExpressionType, b: ExpressionType): boolean {
  if (a.kind !== b.kind) return false
  switch (a.kind) {
    case 'list':
    case 'source': return sameType(a.item, (b as typeof a).item)
    case 'optional': return sameType(a.type, (b as typeof a).type)
    case 'object': {
      const other = (b as typeof a).fields
      const keys = Object.keys(a.fields)
      return keys.length === Object.keys(other).length && keys.every(key => Object.hasOwn(other, key) && sameType(a.fields[key]!, other[key]!))
    }
    default: return true
  }
}

/**
 * Whether a value of `actual` may be stored where exactly `wanted` is kept (a client island's state): the same type,
 * down to a list's items and a record's fields, with a URL counted as text; nothing only where `wanted` may be
 * nothing. Stricter than `fits`, which looks at the kind alone.
 */
export function assignable(actual: ExpressionType, wanted: ExpressionType): boolean {
  if (actual.kind === 'null') return wanted.kind === 'optional' || wanted.kind === 'null'
  if (actual.kind === 'optional') return wanted.kind === 'optional' && assignable(actual.type, wanted.type)
  if (wanted.kind === 'optional') return assignable(actual, wanted.type)
  if (textual(actual.kind) && textual(wanted.kind)) return wanted.kind === 'text' || actual.kind === 'url'
  if (actual.kind !== wanted.kind) return false
  switch (actual.kind) {
    case 'list':
    case 'source': return assignable(actual.item, (wanted as typeof actual).item)
    case 'object': {
      const fields = (wanted as typeof actual).fields
      const keys = Object.keys(fields)
      return keys.length === Object.keys(actual.fields).length && keys.every(key => Object.hasOwn(actual.fields, key) && assignable(actual.fields[key]!, fields[key]!))
    }
    default: return true
  }
}

/**
 * The one type both `a` and `b` fit, for a ternary's branches and `??`: the same type, text for text and a URL,
 * optional when one of them may be nothing. Null when they don't have one.
 */
export function unify(a: ExpressionType, b: ExpressionType): ExpressionType | null {
  if (a.kind === 'null') return optional(b)
  if (b.kind === 'null') return optional(a)
  if (a.kind === 'optional' || b.kind === 'optional') {
    const inner = unify(required(a), required(b))
    return inner && optional(inner)
  }
  if (sameType(a, b)) return a
  if (textual(a.kind) && textual(b.kind)) return t.text
  if (a.kind === 'list' && b.kind === 'list') {
    const item = unify(a.item, b.item)
    return item && t.list(item)
  }
  return null
}

const ARTICLE: Record<TypeKind, string> = {
  text: 'text',
  number: 'a number',
  boolean: 'on/off (true or false)',
  date: 'a date',
  money: 'an amount of money',
  url: 'a URL',
  richtext: 'rich text',
  link: 'a link',
  image: 'an image',
  null: 'nothing (null)',
  list: 'a list',
  object: 'a record',
  source: 'a data source'
}

/** A type in plain English, for messages: `a list of text`, `a number or nothing`. */
export function describeType(type: ExpressionType): string {
  switch (type.kind) {
    case 'optional': return `${describeType(type.type)} or nothing`
    case 'list': return `a list of ${plural(type.item)}`
    case 'source': return `a data source of ${plural(type.item)}`
    case 'object': {
      const keys = Object.keys(type.fields)
      return keys.length ? `a record (${keys.slice(0, 4).join(', ')}${keys.length > 4 ? ', …' : ''})` : 'a record without fields'
    }
    default: return ARTICLE[type.kind]
  }
}

function plural(type: ExpressionType): string {
  switch (type.kind) {
    case 'text': return 'text'
    case 'number': return 'numbers'
    case 'boolean': return 'on/off values'
    case 'object': return 'records'
    default: return describeType(type).replace(/^an? /, '')
  }
}

/**
 * What a place needs: the kinds of value it takes, and whether it takes nothing. The tree maps each of its places to
 * one (`@shadestack/tree`, `createExpressionChecker`): a text shows nothing when its value is empty, a condition must
 * decide.
 */
export interface Expected {
  kinds: readonly TypeKind[]
  /** Whether a value that may be nothing is accepted here. Default false. */
  empty?: boolean
}

/** Whether a value of `actual` may stand where `expected` is needed. */
export function fits(actual: ExpressionType, expected: Expected): boolean {
  if (actual.kind === 'null') return !!expected.empty
  if (actual.kind === 'optional') return !!expected.empty && fits(actual.type, expected)
  return expected.kinds.includes(actual.kind)
}

/** An `Expected` in plain English: `text or a URL`. */
export function describeExpected(expected: Expected): string {
  const kinds = expected.kinds.map(kind => ARTICLE[kind])
  const list = kinds.length > 1 ? `${kinds.slice(0, -1).join(', ')} or ${kinds.at(-1)!}` : kinds[0] ?? 'nothing'
  return expected.empty ? `${list} (or nothing)` : list
}

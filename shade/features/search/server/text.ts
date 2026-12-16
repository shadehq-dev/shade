import type { FieldDescriptor, JsonField, SearchWeight } from '../../../modules/content/fields/index.ts'
import type { SearchPart } from './search.sql.ts'

/*
 * The text of an entry by field (decision 0008 point 12.3): which fields count, with what weight, as plain text. Pure: the
 * database and the modules' `searchText` are the callers'.
 */

/** The most text one field and one document put in the index (a tsvector holds a megabyte). */
export const MAX_PART_CHARS = 50_000
const MAX_DOCUMENT_CHARS = 400_000

const BEST_FIRST = ['A', 'B', 'C', 'D'] as const

/** The weight a field counts with, or null when it is not searched: its own `search` option, else what its kind says. */
export function weightOf(field: FieldDescriptor, isTitle: boolean): SearchWeight | null {
  if (field.search === false) return null
  if (field.search !== undefined) return field.search
  if (isTitle) return 'A'
  switch (field.kind) {
    case 'text':
    case 'slug':
      return 'B'
    case 'textarea':
    case 'richtext':
      return 'C'
    default:
      return null
  }
}

/** Control characters (a NUL breaks Postgres) become spaces; the highlights' markers are control characters too. */
// eslint-disable-next-line no-control-regex -- that is the point
const CONTROL = /[\u0000-\u001f\u007f]+/g
export const plain = (text: string): string => text.replace(CONTROL, ' ').trim()

/** A rich text document's words, blocks apart. */
export function richTextToPlain(node: unknown): string {
  const out: string[] = []
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return
    const { text, content } = value as { text?: unknown, content?: unknown }
    if (typeof text === 'string') out.push(text)
    if (Array.isArray(content)) {
      for (const child of content) visit(child)
      out.push(' ')
    }
  }
  visit(node)
  return plain(out.join(''))
}

/** What a json field's module makes of its value, or null when nothing does. */
export type JsonText = (field: JsonField, value: unknown) => Promise<string | null>

interface PartsOptions {
  /** The top-level field that is the entry's title. */
  titleField: string | null
  /** The top-level fields the public API gives; null: every field (a draft's text, or a public API without a list). */
  publicFields: ReadonlySet<string> | null
  jsonText: JsonText
}

/** The text of `data` by field, best weight first: one part per field path and weight, repeaters' items together. */
export async function collectParts(fields: readonly FieldDescriptor[], data: Record<string, unknown>, options: PartsOptions): Promise<SearchPart[]> {
  const found = new Map<string, SearchPart>()
  let total = 0
  const add = (path: string, weight: SearchWeight, raw: string): void => {
    const text = plain(raw).slice(0, MAX_PART_CHARS)
    if (!text || total >= MAX_DOCUMENT_CHARS) return
    const key = `${path}|${weight}`
    const part = found.get(key)
    if (part) {
      if (part.text.length >= MAX_PART_CHARS) return
      part.text = `${part.text} ${text}`.slice(0, MAX_PART_CHARS)
    } else {
      found.set(key, { field: path, weight, text })
    }
    total += text.length
  }

  const visit = async (level: readonly FieldDescriptor[], values: Record<string, unknown>, prefix: string[], top: boolean): Promise<void> => {
    for (const field of level) {
      if (top && options.publicFields && !options.publicFields.has(field.name)) continue
      if (field.search === false) continue
      const value = values[field.name]
      if (value === null || value === undefined) continue
      const path = [...prefix, field.name].join('.')
      if (field.kind === 'group') {
        if (typeof value === 'object') await visit(field.fields, value as Record<string, unknown>, [...prefix, field.name], false)
        continue
      }
      if (field.kind === 'repeater') {
        if (Array.isArray(value)) for (const item of value) if (item && typeof item === 'object') await visit(field.fields, item as Record<string, unknown>, [...prefix, field.name], false)
        continue
      }
      const isTitle = top && field.name === options.titleField
      if (field.kind === 'json') {
        const weight = field.search ?? 'C'
        const text = await options.jsonText(field, value)
        if (text) add(path, weight, text)
        continue
      }
      const weight = weightOf(field, isTitle)
      if (!weight) continue
      if (field.kind === 'richtext') add(path, weight, richTextToPlain(value))
      else if (field.kind === 'emails' && Array.isArray(value)) add(path, weight, value.filter(item => typeof item === 'string').join(' '))
      else if (typeof value === 'string') add(path, weight, value)
    }
  }
  await visit(fields, data, [], true)
  return [...found.values()].sort((a, b) => BEST_FIRST.indexOf(a.weight) - BEST_FIRST.indexOf(b.weight))
}

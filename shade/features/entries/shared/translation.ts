import { fieldType, hasTranslatable, isTranslatable } from '../../../fields/index.ts'
import type { FieldDescriptor } from '../../../fields/index.ts'

type Data = Record<string, unknown>

/**
 * The text of one language to send to the server (decision 0005), from the entry as the editor shows it in that
 * language (`data`: the server's translation laid over the default language).
 *
 * Translatable fields only: group members as objects, repeater items as `{ id, …members }`. A json field (a page's tree holds every
 * language itself) is never sent here (decision 0014). Text that was `missing` when loaded (it shows
 * the default language) and was not changed is left out, so it keeps falling back instead of being saved as a
 * copy; a save replaces the language's text, so everything else is sent.
 */
export function toTranslation(fields: readonly FieldDescriptor[], data: Data, loaded: Data, missing: ReadonlySet<string>): Data {
  const unchangedFallback = (path: string, value: unknown) => missing.has(path) && same(value, at(loaded, path))
  return collect(fields, data, '', unchangedFallback)
}

function collect(fields: readonly FieldDescriptor[], data: Data, base: string, skip: (path: string, value: unknown) => boolean): Data {
  const out: Data = {}
  const path = (name: string) => (base ? `${base}.${name}` : name)
  for (const field of fields) {
    const value = data[field.name]
    const nested = fieldType(field).nested?.(field)
    if (nested) {
      if (!hasTranslatable(nested.fields)) continue
      if (nested.table === 'same') {
        const group = collect(nested.fields, (value as Data | null) ?? {}, path(field.name), skip)
        if (Object.keys(group).length) out[field.name] = group
      } else {
        const items = ((value as Data[] | null) ?? []).flatMap((item, index) => typeof item.id === 'string'
          ? [{ id: item.id, ...collect(nested.fields, item, `${path(field.name)}.${index}`, skip) }]
          : [])
        if (items.length) out[field.name] = items
      }
    } else if (isTranslatable(field) && !skip(path(field.name), value)) {
      out[field.name] = value
    }
  }
  return out
}

/** The value at a dotted path (`items.2.label`). */
function at(data: Data, path: string): unknown {
  return path.split('.').reduce<unknown>((node, key) => (node as Data | null | undefined)?.[key], data)
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'blockquote', 'codeBlock'])

/**
 * A translatable value as plain text, to show the default language's text next to an out-of-date translation (decision
 * 0005 point 7.1): text as it is, a rich text document's text with its blocks on lines of their own.
 */
export function plainText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  const lines: string[] = []
  let line = ''
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    const { type, text, content } = node as { type?: string, text?: unknown, content?: unknown }
    if (typeof text === 'string') line += text
    if (type === 'hardBreak') line += '\n'
    if (Array.isArray(content)) content.forEach(walk)
    if (type && BLOCKS.has(type) && line) {
      lines.push(line)
      line = ''
    }
  }
  walk(value)
  if (line) lines.push(line)
  return lines.join('\n')
}

import type { AttributeValues } from './resolved'

/*
 * The names every writer checks before it writes a resolved element (decision 0063): the core's `toHtml`, the four
 * renderers and the DOM patcher alike. A resolved tree only holds tags and attributes from the allow-lists, but a
 * renderer can't know that what it was given came from `resolvePage` (a cache, a framework's page data, a bug), so
 * it checks again: an element whose tag fails is left out with what is in it, an attribute whose name fails is left
 * off, and nothing throws. No imports: the browser loads it with the islands.
 */

const TAG_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
const ATTRIBUTE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/** Whether a resolved element's tag may be written: lowercase letters and digits, words joined by `-`. */
export const isWritableTag = (tag: unknown): tag is string => typeof tag === 'string' && tag.length <= 64 && TAG_NAME.test(tag)

/** Whether an attribute may be written: a checked name, never an event handler (`on…`). */
export const isWritableAttribute = (name: string): boolean => name.length <= 64 && ATTRIBUTE_NAME.test(name) && !/^on/i.test(name)

/** The void elements a resolved tree holds (the tree's `content: 'none'` tags): they have no children and no end tag. */
const VOID_TAGS: ReadonlySet<string> = new Set(['area', 'br', 'col', 'embed', 'hr', 'img', 'input', 'source', 'track', 'wbr'])

/** Whether an element is void (`img`, `br`, `input`): written without children or an end tag. */
export const isVoidTag = (tag: string): boolean => VOID_TAGS.has(tag)

/** The attributes a renderer writes: those whose names pass `isWritableAttribute`, values a string or `true`. */
export function writableAttributes(attributes: AttributeValues): AttributeValues {
  const out: AttributeValues = {}
  for (const [name, value] of Object.entries(attributes)) {
    if (isWritableAttribute(name) && (typeof value === 'string' || value === true)) out[name] = value
  }
  return out
}

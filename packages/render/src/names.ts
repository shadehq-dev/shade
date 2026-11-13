import type { AttributeValues } from './resolved.ts'

/*
 * The names every writer checks before it writes a resolved element (decision 0017): the core's `toHtml`, the four
 * renderers and the DOM patcher alike. A resolved tree only holds tags and attributes from the allow-lists, but a
 * renderer can't know that what it was given came from `resolvePage` (a cache, a framework's page data, a bug), so
 * it checks again: an element whose tag fails is left out with what is in it, an attribute whose name fails is left
 * off, and nothing throws. No imports: the browser loads it with the islands.
 */

const TAG_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
const ATTRIBUTE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/** Tags that run or load something, which no tree holds (the tree's allow-list and the embed sanitiser refuse them). */
const NEVER_TAGS: ReadonlySet<string> = new Set(['script', 'style', 'iframe', 'object', 'embed'])

/**
 * Whether a resolved element's tag may be written: lowercase letters and digits, words joined by `-`, and none that
 * runs or loads something (`script`, `style`, `iframe`, `object`, `embed`).
 */
export const isWritableTag = (tag: unknown): tag is string => typeof tag === 'string' && tag.length <= 64 && TAG_NAME.test(tag) && !NEVER_TAGS.has(tag)

/** The `<svg>` start tag `iconSvg` writes (`icons.ts`): its size, and its accessible name or none. */
const ICON_START = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d{1,4} \d{1,4}" width="1em" height="1em" class="shade-icon" (?:role="img" aria-label="[^"<>]*"|aria-hidden="true")>/
/**
 * What the icon set's SVG holds inside it: its shapes, start and end tags, with drawing attributes whose values are
 * numbers, path data, colour keywords or hex colours. No link, event, style or other element can stand in it.
 */
const ICON_BODY = /^(?:<(?:g|path|circle|rect|ellipse|line|polyline|polygon)(?: (?:fill|stroke|stroke-linecap|stroke-linejoin|stroke-width|d|cx|cy|r|width|height|x|y|rx|ry|x1|y1|x2|y2|points|clip-rule|fill-rule|opacity)="[A-Za-z0-9 .,#%+-]*")*\s*\/?>|<\/(?:g|path|circle|rect|ellipse|line|polyline|polygon)>)*$/

/**
 * Whether an icon node's SVG is one `iconSvg` writes, so a renderer may write it as markup: its start tag, only the
 * icon set's shapes, one `</svg>` at the end. Every renderer checks it and leaves out an icon that fails (a cache, a
 * framework's page data, a bug), as the DOM patcher rebuilds an icon from SVG's own elements.
 */
export function isIconSvg(svg: unknown): svg is string {
  if (typeof svg !== 'string' || svg.length > 20_000 || !svg.endsWith('</svg>')) return false
  const start = ICON_START.exec(svg)
  return start !== null && ICON_BODY.test(svg.slice(start[0].length, -'</svg>'.length))
}

/** Whether an attribute may be written: a checked name, never an event handler (`on…`). */
export const isWritableAttribute = (name: string): boolean => name.length <= 64 && ATTRIBUTE_NAME.test(name) && !/^on/i.test(name)

/**
 * The void elements a resolved tree holds (the tree's `content: 'none'` tags, `names.test.ts` holds them in step): they
 * have no children and no end tag. Every renderer writes them with `isVoidTag`.
 */
export const VOID_TAGS: ReadonlySet<string> = new Set(['br', 'col', 'hr', 'img', 'input', 'source', 'track', 'wbr'])

/**
 * Every element HTML parses as void, the obsolete ones (`param`, `frame`, `keygen`) and those a tree never holds (`area`,
 * `base`, `embed`, `link`, `meta`) too: for reading HTML that came from elsewhere (an embed, a renderer's output), never for writing.
 */
export const HTML_VOID_ELEMENTS: ReadonlySet<string> = new Set([...VOID_TAGS, 'area', 'base', 'embed', 'frame', 'keygen', 'link', 'meta', 'param'])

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

/**
 * Whether a structured data text may be written as a script's text as it is (`headData`'s `jsonLd`): a string with
 * no `<`, `>` or `&` in it, as `scriptJson` gives, so nothing in it can end the script or start a comment. Every
 * JSON-LD writer checks it and leaves out an entry that fails (a cache, a framework's page data, a bug).
 */
export const isScriptJson = (json: unknown): json is string => typeof json === 'string' && !/[<>&]/.test(json)

import { LINK_SCHEMES, WEB_SCHEMES } from './urls'

/*
 * The HTML an element node may be: an allow-list of tags, each with what it may contain, where it may stand and which
 * attributes it takes (editor plan rule 3). Everything not listed is refused: no `script`, `style`, `iframe`, `object`,
 * `svg`, `template`, `link`, `meta` or `base`, no `on*` attributes, no `style`, `srcdoc` or `formaction`. A raw HTML
 * embed is a separate permission and not an element (editor plan, rule 1).
 *
 * The content rules follow the HTML standard closely enough that a browser builds exactly the tree it is given: it
 * never closes a `p` early around a `div` or moves a misplaced table cell. That keeps each element's `data-shade-node`
 * marker (editor plan C1) on the node it belongs to.
 */

/**
 * What an element may contain:
 * - `flow`: any element and text; `phrasing`: text and phrasing elements only (inside a `p`, a heading, a `span`);
 * - `transparent`: what its parent may contain (`a`, `ins`, `del`);
 * - `text`: text only (`option`, `textarea`); `none`: nothing (a void element such as `img`);
 * - `{ only }`: just these tags, no text (`ul` holds `li`).
 */
export type ContentModel = 'flow' | 'phrasing' | 'transparent' | 'text' | 'none' | { only: readonly string[] }

/**
 * What an attribute's literal is, and whether a binding may give it:
 * - `text`: translatable text (`Translated`), bindable: `title`, `alt`, `aria-label`, `placeholder`;
 * - `string`: one string in every language, bindable: an input's `value`, a `name`;
 * - `url`: a string passing the scheme allow-list `schemes`, bindable (checked again when rendered);
 * - `number`: within `min`/`max`, a whole number when `integer`, bindable; `boolean`: present or not, bindable;
 * - `id` (one id), `ids` (space-separated ids), `enum` (one of `values`), `tokens` (space-separated, each from
 *   `values`), `language`: literal only, so a binding can never set `target`, `rel` or `type`.
 */
export type AttributeSpec
  = | { kind: 'text' }
    | { kind: 'string', max?: number }
    | { kind: 'url', schemes: readonly string[] }
    | { kind: 'number', min?: number, max?: number, integer?: boolean }
    | { kind: 'boolean' }
    | { kind: 'id' }
    | { kind: 'ids' }
    | { kind: 'enum', values: readonly string[] }
    | { kind: 'tokens', values: readonly string[] }
    | { kind: 'language' }

/** The attribute kinds a binding may give. */
export const BINDABLE_ATTRIBUTES: ReadonlySet<AttributeSpec['kind']> = new Set(['text', 'string', 'url', 'number', 'boolean'])

/** One allowed tag. */
export interface TagSpec {
  /** Whether it is phrasing content, so it may stand where only phrasing is allowed. */
  phrasing: boolean
  content: ContentModel
  /** The tags it must stand directly in (If, Each, islands and slots in between don't count). */
  parents?: readonly string[]
  /**
   * Whether it is interactive content: `always` (button, input), `href` (only with an `href`: `a`), `controls` (only
   * with `controls`: audio, video). Any element with a `tabindex` is interactive too.
   */
  interactive?: 'always' | 'href' | 'controls'
  /** No interactive element anywhere inside it (`a`, `button`). */
  noInteractiveInside?: boolean
  /** Tags that may not appear anywhere inside it (`a` in `a`, `form` in `form`). */
  notInside?: readonly string[]
  /** Its own attributes, on top of `GLOBAL_ATTRIBUTES`. */
  attributes?: Readonly<Record<string, AttributeSpec>>
}

const text = { kind: 'text' } as const
const str = { kind: 'string' } as const
const bool = { kind: 'boolean' } as const
const id = { kind: 'id' } as const
const ids = { kind: 'ids' } as const
const int = (min: number, max: number) => ({ kind: 'number', min, max, integer: true }) as const
const num = { kind: 'number' } as const
const oneOf = (...values: string[]) => ({ kind: 'enum', values }) as const
const webUrl = { kind: 'url', schemes: WEB_SCHEMES } as const
const linkUrl = { kind: 'url', schemes: LINK_SCHEMES } as const

/** Attributes every allowed tag takes. `data-*` attributes are allowed too (see `attributeSpec`), except `data-shade-*`. */
export const GLOBAL_ATTRIBUTES: Readonly<Record<string, AttributeSpec>> = {
  'id': id,
  'title': text,
  'lang': { kind: 'language' },
  'dir': oneOf('ltr', 'rtl', 'auto'),
  // Only 0 (in the tab order) and -1 (focusable by script): a positive tabindex breaks the page's focus order.
  'tabindex': int(-1, 0),
  'translate': oneOf('yes', 'no'),
  'aria-label': text,
  'aria-labelledby': ids,
  'aria-describedby': ids,
  'aria-hidden': oneOf('true')
}

const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']
const SECTIONING = ['article', 'aside', 'nav', 'section']

const flow = (spec: Partial<TagSpec> = {}): TagSpec => ({ phrasing: false, content: 'flow', ...spec })
const phrasing = (spec: Partial<TagSpec> = {}): TagSpec => ({ phrasing: true, content: 'phrasing', ...spec })
const block = (spec: Partial<TagSpec> = {}): TagSpec => ({ phrasing: false, content: 'phrasing', ...spec })
const empty = (spec: Partial<TagSpec> = {}): TagSpec => ({ phrasing: true, content: 'none', ...spec })

const media = {
  src: webUrl,
  controls: bool,
  muted: bool,
  loop: bool,
  autoplay: bool,
  preload: oneOf('none', 'metadata', 'auto')
} as const

const formControl = { name: str, disabled: bool, required: bool, autocomplete: str } as const

/** Every tag an element node may have. */
export const TAGS: Readonly<Record<string, TagSpec>> = {
  // Sections and landmarks.
  header: flow({ notInside: ['header', 'footer', 'main'] }),
  footer: flow({ notInside: ['header', 'footer', 'main'] }),
  main: flow(),
  nav: flow({ notInside: ['main'] }),
  section: flow(),
  article: flow({ notInside: ['main'] }),
  aside: flow({ notInside: ['main'] }),
  search: flow(),
  address: flow({ notInside: [...HEADINGS, ...SECTIONING, 'header', 'footer', 'address'] }),
  hgroup: { phrasing: false, content: { only: [...HEADINGS, 'p'] } },
  ...Object.fromEntries(HEADINGS.map(tag => [tag, block()])),

  // Grouping.
  div: flow(),
  p: block(),
  pre: block(),
  blockquote: flow({ attributes: { cite: webUrl } }),
  figure: flow(),
  figcaption: flow({ parents: ['figure'] }),
  ul: { phrasing: false, content: { only: ['li'] } },
  ol: { phrasing: false, content: { only: ['li'] }, attributes: { start: int(-1_000_000, 1_000_000), reversed: bool, type: oneOf('1', 'a', 'A', 'i', 'I') } },
  li: flow({ parents: ['ul', 'ol'], attributes: { value: int(-1_000_000, 1_000_000) } }),
  dl: { phrasing: false, content: { only: ['dt', 'dd', 'div'] } },
  dt: flow({ parents: ['dl', 'div'], notInside: [...HEADINGS, ...SECTIONING, 'header', 'footer'] }),
  dd: flow({ parents: ['dl', 'div'] }),
  hr: { phrasing: false, content: 'none' },

  // Text.
  a: {
    phrasing: true,
    content: 'transparent',
    interactive: 'href',
    noInteractiveInside: true,
    notInside: ['a'],
    attributes: {
      href: linkUrl,
      target: oneOf('_self', '_blank'),
      rel: { kind: 'tokens', values: ['nofollow', 'noopener', 'noreferrer', 'sponsored', 'ugc', 'external', 'me'] },
      hreflang: { kind: 'language' },
      download: bool
    }
  },
  span: phrasing(),
  strong: phrasing(),
  em: phrasing(),
  b: phrasing(),
  i: phrasing(),
  u: phrasing(),
  s: phrasing(),
  small: phrasing(),
  mark: phrasing(),
  code: phrasing(),
  kbd: phrasing(),
  samp: phrasing(),
  var: phrasing(),
  sub: phrasing(),
  sup: phrasing(),
  abbr: phrasing(),
  cite: phrasing(),
  bdi: phrasing(),
  q: phrasing({ attributes: { cite: webUrl } }),
  dfn: phrasing({ notInside: ['dfn'] }),
  time: phrasing({ attributes: { datetime: str } }),
  data: phrasing({ attributes: { value: str } }),
  ins: { phrasing: true, content: 'transparent', attributes: { cite: webUrl, datetime: str } },
  del: { phrasing: true, content: 'transparent', attributes: { cite: webUrl, datetime: str } },
  br: empty(),
  wbr: empty(),

  // Media. Images in srcset and sizes are the renderers' (B4), from the media library.
  img: empty({
    attributes: {
      src: webUrl,
      alt: text,
      width: int(1, 10_000),
      height: int(1, 10_000),
      loading: oneOf('lazy', 'eager'),
      decoding: oneOf('async', 'sync', 'auto')
    }
  }),
  picture: { phrasing: true, content: { only: ['source', 'img'] } },
  source: { phrasing: false, content: 'none', parents: ['picture', 'audio', 'video'], attributes: { src: webUrl, type: str, media: str } },
  track: {
    phrasing: false,
    content: 'none',
    parents: ['audio', 'video'],
    attributes: { src: webUrl, kind: oneOf('subtitles', 'captions', 'descriptions', 'chapters'), srclang: { kind: 'language' }, label: text, default: bool }
  },
  audio: { phrasing: true, content: { only: ['source', 'track'] }, interactive: 'controls', notInside: ['audio', 'video'], attributes: media },
  video: {
    phrasing: true,
    content: { only: ['source', 'track'] },
    interactive: 'controls',
    notInside: ['audio', 'video'],
    attributes: { ...media, poster: webUrl, playsinline: bool, width: int(1, 10_000), height: int(1, 10_000) }
  },

  // Tables.
  table: { phrasing: false, content: { only: ['caption', 'colgroup', 'thead', 'tbody', 'tfoot', 'tr'] } },
  caption: flow({ parents: ['table'], notInside: ['table'] }),
  colgroup: { phrasing: false, content: { only: ['col'] }, parents: ['table'], attributes: { span: int(1, 1000) } },
  col: { phrasing: false, content: 'none', parents: ['colgroup'], attributes: { span: int(1, 1000) } },
  thead: { phrasing: false, content: { only: ['tr'] }, parents: ['table'] },
  tbody: { phrasing: false, content: { only: ['tr'] }, parents: ['table'] },
  tfoot: { phrasing: false, content: { only: ['tr'] }, parents: ['table'] },
  tr: { phrasing: false, content: { only: ['th', 'td'] }, parents: ['table', 'thead', 'tbody', 'tfoot'] },
  th: flow({
    parents: ['tr'],
    notInside: [...HEADINGS, ...SECTIONING, 'header', 'footer'],
    attributes: { colspan: int(1, 1000), rowspan: int(0, 65_534), headers: ids, scope: oneOf('row', 'col', 'rowgroup', 'colgroup'), abbr: text }
  }),
  td: flow({ parents: ['tr'], attributes: { colspan: int(1, 1000), rowspan: int(0, 65_534), headers: ids } }),

  // Disclosure.
  details: flow({ interactive: 'always', attributes: { open: bool, name: str } }),
  summary: block({ parents: ['details'] }),

  // Forms. A form has no `action` or `method`: where its data goes is the renderer's form handling (B4), never an
  // address in the tree.
  form: flow({ notInside: ['form'], attributes: { name: str, novalidate: bool } }),
  fieldset: flow({ attributes: { name: str, disabled: bool } }),
  legend: block({ parents: ['fieldset'] }),
  label: phrasing({ interactive: 'always', notInside: ['label'], attributes: { for: id } }),
  button: phrasing({
    interactive: 'always',
    noInteractiveInside: true,
    attributes: { type: oneOf('button', 'submit', 'reset'), name: str, value: str, disabled: bool }
  }),
  input: empty({
    interactive: 'always',
    attributes: {
      ...formControl,
      // No `file` (uploads are a form handler's) and no `password` (sign-in is SHADE's visitor accounts, decision 0016).
      type: oneOf('text', 'email', 'tel', 'url', 'number', 'search', 'checkbox', 'radio', 'date', 'time', 'datetime-local', 'month', 'week', 'range', 'color', 'hidden', 'submit', 'reset', 'button'),
      value: str,
      placeholder: text,
      readonly: bool,
      checked: bool,
      multiple: bool,
      min: str,
      max: str,
      step: str,
      minlength: int(0, 100_000),
      maxlength: int(0, 100_000),
      size: int(1, 1000),
      pattern: str,
      list: id
    }
  }),
  textarea: {
    phrasing: true,
    content: 'text',
    interactive: 'always',
    attributes: { ...formControl, placeholder: text, readonly: bool, rows: int(1, 1000), cols: int(1, 1000), minlength: int(0, 100_000), maxlength: int(0, 100_000) }
  },
  select: { phrasing: true, content: { only: ['option', 'optgroup', 'hr'] }, interactive: 'always', attributes: { ...formControl, multiple: bool, size: int(1, 1000) } },
  optgroup: { phrasing: false, content: { only: ['option'] }, parents: ['select'], attributes: { label: text, disabled: bool } },
  option: { phrasing: false, content: 'text', parents: ['select', 'optgroup'], attributes: { value: str, label: text, selected: bool, disabled: bool } },
  output: phrasing({ attributes: { for: ids, name: str } }),
  meter: phrasing({ notInside: ['meter'], attributes: { value: num, min: num, max: num, low: num, high: num, optimum: num } }),
  progress: phrasing({ notInside: ['progress'], attributes: { value: num, max: num } })
}

/** Whether `tag` is on the allow-list. */
export const isAllowedTag = (tag: string): boolean => Object.hasOwn(TAGS, tag)

/** A void element: it has no children (`img`, `br`, `input`). */
export const isVoid = (tag: string): boolean => TAGS[tag]?.content === 'none'

/** `data-*` names an editor may use; `data-shade-*` is the renderers' (node markers). */
const DATA_ATTRIBUTE = /^data-(?!shade-)[a-z][a-z0-9-]{0,40}$/

/** The spec of attribute `name` on `tag`, or undefined when it is not allowed there. */
export function attributeSpec(tag: string, name: string): AttributeSpec | undefined {
  const own = TAGS[tag]?.attributes
  if (own && Object.hasOwn(own, name)) return own[name]
  if (Object.hasOwn(GLOBAL_ATTRIBUTES, name)) return GLOBAL_ATTRIBUTES[name]
  if (DATA_ATTRIBUTE.test(name)) return str
  return undefined
}

/** An event handler attribute (`onclick`, `onLoad`): never allowed, whatever the tag. */
export const isEventAttribute = (name: string): boolean => /^on/i.test(name)

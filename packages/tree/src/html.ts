import { LINK_SCHEMES, WEB_SCHEMES } from './urls.ts'
import type { ValueType } from './values.ts'

/*
 * The HTML an element node may be: an allow-list of tags, each with what it may contain, where it may stand and which
 * attributes it takes (editor plan rule 3). Everything not listed is refused: no `script`, `style`, `iframe`, `object`,
 * `svg`, `template`, `link`, `meta` or `base`, no `on*` attributes, no `style`, `srcdoc` or `formaction`. A raw HTML
 * embed is not an element but its own node type (`embed`, nodes.ts), behind a separate permission (editor plan, rule 1).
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
 * - `string`: one string in every language, bindable: an input's `value`;
 * - `url`: a string passing the scheme allow-list `schemes` (relative URLs always pass), bindable (checked again
 *   when rendered); with `entries`, also a link to an entry with an address (`EntryLink`: a page by id), which the
 *   renderer resolves to its address in the page's language, as navigation links are (a link's `href`);
 * - `image`: a media library image (`{ mediaId }`, its address resolved by the renderer) or an address on the site,
 *   bindable (an image field): an `img`'s `src` and a video's `poster`;
 * - `media`: a media library file of a type in `accept` (`{ mediaId }`, resolved and its type checked by the
 *   renderer) or an address on the site or over https, bindable as a URL: audio's, video's, source's and track's `src`;
 * - `number`: within `min`/`max`, a whole number when `integer`, bindable; `boolean`: present or not, bindable;
 * - `language`: a language code (`LanguageCode`), bindable (checked again when rendered): a language switcher's
 *   `lang` and `hreflang` from `page.languages` (editor plan C5c);
 * - `id` (one id), `ids` (space-separated ids), `name` (a form control's or form's name), `enum` (one of `values`),
 *   `tokens` (space-separated, each from `values`): literal only, so a binding can never set `target`,
 *   `rel`, `type`, an id or a name. Ids and names are never a DOM property's name (`isDomPropertyName`). An `enum`
 *   marked `bindable` may come from a binding as text, held to its `values` when rendered (`aria-current`, which a
 *   menu sets from its items' `current`).
 */
export type AttributeSpec
  = | { kind: 'text' }
    | { kind: 'string', max?: number }
    | { kind: 'url', schemes: readonly string[], entries?: boolean }
    | { kind: 'image' }
    | { kind: 'media', accept: readonly string[] }
    | { kind: 'number', min?: number, max?: number, integer?: boolean }
    | { kind: 'boolean' }
    | { kind: 'id' }
    | { kind: 'ids' }
    | { kind: 'name' }
    | { kind: 'enum', values: readonly string[], bindable?: boolean }
    | { kind: 'tokens', values: readonly string[] }
    | { kind: 'language' }

/** The attribute kinds a binding may give; an `enum` only when it is marked `bindable` (`isBindable`). */
export const BINDABLE_ATTRIBUTES: ReadonlySet<AttributeSpec['kind']> = new Set(['text', 'string', 'url', 'image', 'media', 'number', 'boolean', 'language'])

/** Whether a binding may give an attribute of this spec. */
export const isBindable = (spec: AttributeSpec): boolean => BINDABLE_ATTRIBUTES.has(spec.kind) || (spec.kind === 'enum' && spec.bindable === true)

const BINDING_TYPES = { text: 'text', string: 'text', url: 'url', image: 'image', media: 'url', number: 'number', boolean: 'boolean', language: 'text', enum: 'text' } as const satisfies Partial<Record<AttributeSpec['kind'], ValueType>>

/** The type a binding of an attribute of this spec must give, or null when it is literal only. */
export const bindingType = (spec: AttributeSpec): ValueType | null => isBindable(spec) ? BINDING_TYPES[spec.kind as keyof typeof BINDING_TYPES] : null

/** One allowed tag. */
export interface TagSpec {
  /** Whether it is phrasing content, so it may stand where only phrasing is allowed. */
  phrasing: boolean
  content: ContentModel
  /** The tags it must stand directly in (If, Each, islands and slots in between don't count). */
  parents?: readonly string[]
  /**
   * For some of `parents`, the tags that parent must itself stand directly in: a `dt` may stand in a `div` only when
   * that `div` stands directly in a `dl` (`{ div: ['dl'] }`).
   */
  parentsIn?: Readonly<Record<string, readonly string[]>>
  /**
   * Whether it is interactive content: `always` (button, input), `href` (only with an `href`: `a`), `controls` (only
   * with `controls`: audio, video). Any element with a `tabindex` is interactive too.
   */
  interactive?: 'always' | 'href' | 'controls'
  /** No interactive element anywhere inside it (`a`, `button`, `summary`). */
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
const name = { kind: 'name' } as const
const int = (min: number, max: number) => ({ kind: 'number', min, max, integer: true }) as const
const num = { kind: 'number' } as const
const oneOf = (...values: string[]) => ({ kind: 'enum', values }) as const
const webUrl = { kind: 'url', schemes: WEB_SCHEMES } as const
const mediaFile = (...accept: string[]) => ({ kind: 'media', accept }) as const
// A link's address: a URL, or a page (or another entry with an address) by id, resolved per language.
const linkUrl = { kind: 'url', schemes: LINK_SCHEMES, entries: true } as const
// A live region's role (WCAG 4.1.3): what changes inside it is read out, politely (`status`) or at once (`alert`). The
// only roles a tree may set: every other element's role is its tag's, so it can't pose as a control it isn't.
const liveRole = { role: oneOf('status', 'alert') } as const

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
  'aria-hidden': oneOf('true'),
  // Which item of a set is the current one: the menu's link to the page shown (`page`), bound to its `current`.
  'aria-current': { kind: 'enum', values: ['page', 'step', 'location', 'date', 'time', 'true'], bindable: true }
}

const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']
const SECTIONING = ['article', 'aside', 'nav', 'section']

const flow = (spec: Partial<TagSpec> = {}): TagSpec => ({ phrasing: false, content: 'flow', ...spec })
const phrasing = (spec: Partial<TagSpec> = {}): TagSpec => ({ phrasing: true, content: 'phrasing', ...spec })
const block = (spec: Partial<TagSpec> = {}): TagSpec => ({ phrasing: false, content: 'phrasing', ...spec })
const empty = (spec: Partial<TagSpec> = {}): TagSpec => ({ phrasing: true, content: 'none', ...spec })

const media = {
  controls: bool,
  muted: bool,
  loop: bool,
  autoplay: bool,
  preload: oneOf('none', 'metadata', 'auto')
} as const

const formControl = { name, disabled: bool, required: bool, autocomplete: str } as const

/** Every tag an element node may have. */
export const TAGS: Readonly<Record<string, TagSpec>> = {
  // Sections and landmarks.
  header: flow({ notInside: ['header', 'footer', 'main'] }),
  footer: flow({ notInside: ['header', 'footer', 'main'] }),
  main: flow(),
  nav: flow({ notInside: ['main'] }),
  section: flow({ attributes: liveRole }),
  article: flow({ notInside: ['main'] }),
  aside: flow({ notInside: ['main'] }),
  search: flow(),
  address: flow({ notInside: [...HEADINGS, ...SECTIONING, 'header', 'footer', 'address'] }),
  hgroup: { phrasing: false, content: { only: [...HEADINGS, 'p'] } },
  ...Object.fromEntries(HEADINGS.map(tag => [tag, block()])),

  // Grouping.
  div: flow({ attributes: liveRole }),
  p: block({ attributes: liveRole }),
  pre: block(),
  blockquote: flow({ attributes: { cite: webUrl } }),
  figure: flow(),
  figcaption: flow({ parents: ['figure'] }),
  ul: { phrasing: false, content: { only: ['li'] } },
  ol: { phrasing: false, content: { only: ['li'] }, attributes: { start: int(-1_000_000, 1_000_000), reversed: bool, type: oneOf('1', 'a', 'A', 'i', 'I') } },
  li: flow({ parents: ['ul', 'ol'], attributes: { value: int(-1_000_000, 1_000_000) } }),
  dl: { phrasing: false, content: { only: ['dt', 'dd', 'div'] } },
  // A `div` groups a term with its descriptions only directly in a `dl`.
  dt: flow({ parents: ['dl', 'div'], parentsIn: { div: ['dl'] }, notInside: [...HEADINGS, ...SECTIONING, 'header', 'footer'] }),
  dd: flow({ parents: ['dl', 'div'], parentsIn: { div: ['dl'] } }),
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
  span: phrasing({ attributes: liveRole }),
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

  // Media. An image is a media library image or a file on the site, never another host's; its srcset (and its other
  // formats) are the renderer's (B4), from the media library, and `sizes` tells the browser which of them to pick. Audio, video and their tracks: the media library, the site or https.
  img: empty({
    attributes: {
      src: { kind: 'image' },
      alt: text,
      // Which of the media library's sizes the browser picks (B4 writes the `srcset`); default `100vw`.
      sizes: { kind: 'string', max: 500 },
      width: int(1, 10_000),
      height: int(1, 10_000),
      loading: oneOf('lazy', 'eager'),
      decoding: oneOf('async', 'sync', 'auto')
    }
  }),
  picture: { phrasing: true, content: { only: ['source', 'img'] } },
  source: { phrasing: false, content: 'none', parents: ['picture', 'audio', 'video'], attributes: { src: mediaFile('video/*', 'audio/*'), type: str, media: str } },
  track: {
    phrasing: false,
    content: 'none',
    parents: ['audio', 'video'],
    attributes: { src: mediaFile('text/vtt'), kind: oneOf('subtitles', 'captions', 'descriptions', 'chapters'), srclang: { kind: 'language' }, label: text, default: bool }
  },
  audio: { phrasing: true, content: { only: ['source', 'track'] }, interactive: 'controls', notInside: ['audio', 'video'], attributes: { ...media, src: mediaFile('audio/*') } },
  video: {
    phrasing: true,
    content: { only: ['source', 'track'] },
    interactive: 'controls',
    notInside: ['audio', 'video'],
    attributes: { ...media, src: mediaFile('video/*'), poster: { kind: 'image' }, playsinline: bool, width: int(1, 10_000), height: int(1, 10_000) }
  },

  // Tables. Rows stand in a thead, tbody or tfoot, never directly in the table (a browser would add a tbody around
  // them, and the tree would no longer match the page).
  table: { phrasing: false, content: { only: ['caption', 'colgroup', 'thead', 'tbody', 'tfoot'] } },
  caption: flow({ parents: ['table'], notInside: ['table'] }),
  colgroup: { phrasing: false, content: { only: ['col'] }, parents: ['table'], attributes: { span: int(1, 1000) } },
  col: { phrasing: false, content: 'none', parents: ['colgroup'], attributes: { span: int(1, 1000) } },
  thead: { phrasing: false, content: { only: ['tr'] }, parents: ['table'] },
  tbody: { phrasing: false, content: { only: ['tr'] }, parents: ['table'] },
  tfoot: { phrasing: false, content: { only: ['tr'] }, parents: ['table'] },
  tr: { phrasing: false, content: { only: ['th', 'td'] }, parents: ['thead', 'tbody', 'tfoot'] },
  th: flow({
    parents: ['tr'],
    notInside: [...HEADINGS, ...SECTIONING, 'header', 'footer'],
    attributes: { colspan: int(1, 1000), rowspan: int(0, 65_534), headers: ids, scope: oneOf('row', 'col', 'rowgroup', 'colgroup'), abbr: text }
  }),
  td: flow({ parents: ['tr'], attributes: { colspan: int(1, 1000), rowspan: int(0, 65_534), headers: ids } }),

  // Disclosure. A summary is what opens its details: nothing interactive inside it.
  details: flow({ interactive: 'always', attributes: { open: bool, name } }),
  summary: block({ parents: ['details'], noInteractiveInside: true }),

  // Forms. A form has no `action` or `method`: where its data goes is the renderer's form handling (B4), never an
  // address in the tree.
  form: flow({ notInside: ['form'], attributes: { name, novalidate: bool } }),
  fieldset: flow({ attributes: { name, disabled: bool } }),
  legend: block({ parents: ['fieldset'] }),
  label: phrasing({ interactive: 'always', notInside: ['label'], attributes: { for: id } }),
  button: phrasing({
    interactive: 'always',
    noInteractiveInside: true,
    attributes: {
      'type': oneOf('button', 'submit', 'reset'),
      name,
      'value': str,
      'disabled': bool,
      // A toggle button's state (a segmented choice, a filter): bound to the island's state, or fixed.
      'aria-pressed': { kind: 'enum', values: ['true', 'false', 'mixed'], bindable: true }
    }
  }),
  input: empty({
    interactive: 'always',
    attributes: {
      ...formControl,
      // No `file` (uploads are a form handler's). A `password` stands only in a form of a client island that only the
      // account action sends (validate.ts), for SHADE's user accounts (decision 0006).
      type: oneOf('text', 'email', 'tel', 'url', 'number', 'search', 'checkbox', 'radio', 'date', 'time', 'datetime-local', 'month', 'week', 'range', 'color', 'hidden', 'submit', 'reset', 'button', 'password'),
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
  output: phrasing({ attributes: { for: ids, name } }),
  meter: phrasing({ notInside: ['meter'], attributes: { value: num, min: num, max: num, low: num, high: num, optimum: num } }),
  progress: phrasing({ notInside: ['progress'], attributes: { value: num, max: num } })
}

/** The spec of `tag`, or undefined when it is not on the allow-list (own keys only: never `constructor` and the like). */
export const tagSpec = (tag: string): TagSpec | undefined => Object.hasOwn(TAGS, tag) ? TAGS[tag] : undefined

/** Whether `tag` is on the allow-list. */
export const isAllowedTag = (tag: string): boolean => Object.hasOwn(TAGS, tag)

/** A void element: it has no children (`img`, `br`, `input`). */
export const isVoid = (tag: string): boolean => tagSpec(tag)?.content === 'none'

/** `data-*` names an editor may use; `data-shade-*` is the renderers' (node markers). */
const DATA_ATTRIBUTE = /^data-(?!shade-)[a-z][a-z0-9-]{0,40}$/

/** The spec of attribute `name` on `tag`, or undefined when it is not allowed there. */
export function attributeSpec(tag: string, name: string): AttributeSpec | undefined {
  const own = tagSpec(tag)?.attributes
  if (own && Object.hasOwn(own, name)) return own[name]
  if (Object.hasOwn(GLOBAL_ATTRIBUTES, name)) return GLOBAL_ATTRIBUTES[name]
  if (DATA_ATTRIBUTE.test(name)) return str
  return undefined
}

/** An event handler attribute (`onclick`, `onLoad`): never allowed, whatever the tag. */
export const isEventAttribute = (name: string): boolean => /^on/i.test(name)

/*
 * DOM clobbering: an element's `id` becomes a property of `window`, and the `name` of a form, an image or an embed of
 * `document`, where it overrides the real one (`<form name="cookie">` makes `document.cookie` the form). A form
 * control's `name` or `id` overrides the form's own properties (`<input name="action">` makes `form.action` the
 * input, `name="submit"` hides `form.submit()`). Scripts on the page (the renderers' islands and form handling, a
 * site's own code) then read an element where they expect a URL, a string or a method. So ids and names may not be
 * the name of a property of Document, HTMLFormElement or Window, or of what they inherit (Node, Element,
 * EventTarget, Object). Named access is case-sensitive, and so is this list.
 */
const DOM_PROPERTIES = [
  // Object.prototype
  'constructor', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', 'toString', 'valueOf', 'prototype',
  // EventTarget, Node, Element, HTMLElement
  'addEventListener', 'removeEventListener', 'dispatchEvent', 'attributes', 'children', 'childNodes', 'childElementCount',
  'firstChild', 'lastChild', 'firstElementChild', 'lastElementChild', 'nextSibling', 'previousSibling', 'nextElementSibling',
  'previousElementSibling', 'parentNode', 'parentElement', 'nodeName', 'nodeType', 'nodeValue', 'ownerDocument', 'baseURI',
  'isConnected', 'textContent', 'innerHTML', 'outerHTML', 'innerText', 'outerText', 'appendChild', 'removeChild', 'insertBefore',
  'replaceChild', 'cloneNode', 'contains', 'normalize', 'hasChildNodes', 'getRootNode', 'querySelector', 'querySelectorAll',
  'getAttribute', 'setAttribute', 'removeAttribute', 'hasAttribute', 'toggleAttribute', 'getAttributeNode', 'setAttributeNode',
  'getElementsByTagName', 'getElementsByClassName', 'insertAdjacentHTML', 'insertAdjacentElement', 'insertAdjacentText',
  'className', 'classList', 'id', 'tagName', 'localName', 'namespaceURI', 'prefix', 'slot', 'style', 'dataset', 'shadowRoot',
  'attachShadow', 'append', 'prepend', 'remove', 'before', 'after', 'replaceWith', 'replaceChildren', 'matches', 'closest',
  'focus', 'blur', 'click', 'hidden', 'title', 'lang', 'dir', 'nonce', 'tabIndex', 'accessKey', 'draggable', 'inert',
  'contentEditable', 'isContentEditable', 'offsetParent', 'part', 'setHTMLUnsafe', 'getHTML',
  // HTMLFormElement
  'acceptCharset', 'action', 'autocomplete', 'elements', 'encoding', 'enctype', 'length', 'method', 'name', 'noValidate',
  'target', 'rel', 'relList', 'submit', 'requestSubmit', 'reset', 'checkValidity', 'reportValidity',
  // Document
  'URL', 'documentURI', 'domain', 'cookie', 'referrer', 'location', 'lastModified', 'readyState', 'body', 'head', 'images',
  'embeds', 'plugins', 'links', 'forms', 'scripts', 'anchors', 'applets', 'all', 'currentScript', 'defaultView',
  'documentElement', 'implementation', 'characterSet', 'charset', 'inputEncoding', 'contentType', 'doctype', 'activeElement',
  'designMode', 'open', 'close', 'write', 'writeln', 'execCommand', 'createElement', 'createElementNS', 'createTextNode',
  'createEvent', 'createRange', 'createComment', 'createDocumentFragment', 'createAttribute', 'getElementById',
  'getElementsByName', 'getSelection', 'importNode', 'adoptNode', 'hasFocus', 'fonts', 'styleSheets', 'adoptedStyleSheets',
  'visibilityState', 'fullscreenElement', 'scrollingElement', 'compatMode', 'evaluate', 'timeline',
  // Window. Not `top`: it can't be overridden (unforgeable), and `#top` is the usual back-to-top anchor.
  'window', 'self', 'parent', 'opener', 'frames', 'frameElement', 'document', 'history', 'navigation', 'navigator',
  'origin', 'status', 'closed', 'localStorage', 'sessionStorage', 'indexedDB', 'crypto', 'performance', 'screen', 'alert',
  'confirm', 'prompt', 'print', 'stop', 'postMessage', 'fetch', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
  'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'eval', 'globalThis', 'customElements', 'trustedTypes',
  'isSecureContext', 'crossOriginIsolated', 'caches', 'console', 'external', 'event', 'scheduler', 'cookieStore',
  'innerWidth', 'innerHeight', 'scrollX', 'scrollY', 'scrollTo', 'scrollBy', 'scroll', 'atob', 'btoa', 'structuredClone',
  'getComputedStyle', 'matchMedia', 'visualViewport', 'devicePixelRatio', 'speechSynthesis', 'clientInformation'
]

const DOM_PROPERTY_NAMES: ReadonlySet<string> = new Set(DOM_PROPERTIES)

/** Whether an `id` or `name` would clobber a property of the document, a form or the window (see above). */
export const isDomPropertyName = (value: string): boolean => DOM_PROPERTY_NAMES.has(value)

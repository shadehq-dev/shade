import type { Expression, PlainValue } from '@shadestack/expressions/evaluation'
import type { AccountStep, AttributeSpec, EventKey, EventName, RouteMethod } from '@shadestack/tree'
import type { RichTextMode } from './richtext.ts'

/*
 * What the rendering core gives the renderers (decision 0017): a **resolved tree** of plain elements and texts, in
 * which every binding, condition, loop, component, slot and variant is already decided on the server, every attribute
 * value is checked and written as a string, and texts are texts (each framework escapes them where it shows them; the
 * core's `toHtml` does the same). Raw HTML never appears: an embed is sanitised into elements too, so no renderer ever
 * sets HTML from a string.
 *
 * Islands are the only parts that are not decided once:
 * - a **server island** is rendered per request with the visitor (decision 0017): resolved with the visitor at once
 *   (`children`), or left as a placeholder with a **payload** to render later (`renderServerIsland`);
 * - a **client island** carries a **template** and its first state: what the browser needs to render it again when
 *   its state changes, and nothing else (`ClientIslandData`).
 *
 * A template is the same resolved nodes plus the few that depend on what is only known later (state, an event, the
 * visitor in a deferred server island): live texts, live attributes, live If and Each, and scope frames for components
 * whose properties are live. Everything else in it is resolved already.
 */

/** An element's attributes in output order: a checked string, or `true` for a boolean attribute that is present. */
export type AttributeValues = Record<string, string | true>

export interface ResolvedElement {
  kind: 'element'
  tag: string
  attributes: AttributeValues
  children: ResolvedNode[]
  /** An Each item's key, on the elements of a live loop's items (for the frameworks' keyed lists). */
  key?: string
  /** Attributes a client island's state sets (React keeps them controlled, the others patch them). */
  bound?: string[]
}

export interface ResolvedText {
  kind: 'text'
  /** The text itself, never HTML: renderers escape it. */
  text: string
}

/**
 * A server island (decision 0017). `children` are its content resolved for this request's visitor; null when it is a
 * placeholder, rendered later from its payload (Astro's `server:defer`). The payload holds content meant for some
 * visitors only (a condition on the visitor keeps both branches until the visitor is known), so it is never part of
 * the nodes: `serverIslandPayload(result, key)` reads it from the result it was resolved in, and no serialisation of a
 * result (a framework's page data, JSON, a structured clone) carries it. Astro encrypts it as `server:defer`'s props;
 * the other frameworks render islands at once.
 */
export interface ResolvedServerIsland {
  kind: 'server-island'
  key: string
  /** The wrapper's attributes: `data-shade-island`, and the edit-mode markers. */
  attributes: AttributeValues
  children: ResolvedNode[] | null
}

/** A client island: rendered with its first state on the server, hydrated in the browser with `island`. */
export interface ResolvedClientIsland {
  kind: 'client-island'
  key: string
  attributes: AttributeValues
  island: ClientIslandData
}

/**
 * A code component (decision 0021): a component the frontend registered in its own code (`codeComponents`), rendered by
 * the frontend's component of that name with the node's properties and its slots' content, resolved like the rest
 * (each framework package renders them with its own nodes component). Its properties are the node's values as plain
 * data; typed properties come with the component library (editor plan C5). Only outside islands: the frontend renders
 * it on the server. In edit mode it stands in a `shade-code` wrapper with the node's markers (`attributes`), which
 * takes no box of its own; outside edit mode `attributes` is empty and it has no wrapper.
 */
export interface ResolvedCode {
  kind: 'code'
  name: string
  nodeId: string
  variant?: string
  props: Record<string, PlainValue>
  slots: Record<string, ResolvedNode[]>
  attributes: AttributeValues
}

/**
 * An icon (`shade:icon`): the icon set's own SVG (`icons.ts`), never anything a tree holds, which each framework writes
 * as it is inside a `shade-icon` wrapper (with the node's markers in edit mode). In a client island too (UI review 6b):
 * its name is fixed, so the server writes its SVG into the island's template, and no icon set goes to the browser.
 */
export interface ResolvedIcon {
  kind: 'icon'
  name: string
  svg: string
  attributes: AttributeValues
}

export type ResolvedNode = ResolvedElement | ResolvedText | ResolvedServerIsland | ResolvedClientIsland | ResolvedCode | ResolvedIcon

/** The tag of an icon's wrapper (`shade-icon { display: contents }` in `render.css`). */
export const ICON_TAG = 'shade-icon'

/** The tag of a code component's wrapper in edit mode (`shade-code { display: contents }` in `render.css`). */
export const CODE_TAG = 'shade-code'

/** The tag every island's wrapper has (`shade-island { display: contents }` in `render.css`). */
export const ISLAND_TAG = 'shade-island'

/** SHADE's widgets' elements, defined in the browser by `defineWidgets` (`@shadestack/render/dom`). */
export const WIDGET_TAGS = ['shade-dialog', 'shade-menu', 'shade-mode-switch', 'shade-navigation', 'shade-pause-motion', 'shade-tabs', 'shade-year'] as const

/**
 * Every custom element a rendered page holds: the wrappers and the widgets. For a framework that must be told which
 * tags are not its own components (Vue's `isCustomElement`); any other `shade-` tag is not SHADE's.
 */
export const SHADE_ELEMENT_TAGS: readonly string[] = [ISLAND_TAG, CODE_TAG, ICON_TAG, ...WIDGET_TAGS]
/** The wrapper's attribute holding the island's key. */
export const ISLAND_ATTRIBUTE = 'data-shade-island'
/** The attribute of an element inside a client island that answers events: its index in the island's handlers. */
export const HANDLER_ATTRIBUTE = 'data-shade-on'

// Templates.

/** A value known on the server. */
export interface StaticValue {
  value: PlainValue
}

/**
 * A value an expression gives later. `with` holds the values of the names it reads that were known on the server,
 * projected to the fields it reads (`{ entry: { title: '…' } }`); the rest (state, an event, a live loop's item, the
 * visitor) comes from the scope it is evaluated in.
 */
export interface LiveValue {
  live: Expression
  with?: Record<string, PlainValue>
}

export type TemplateValue = StaticValue | LiveValue

export const isLive = (value: TemplateValue): value is LiveValue => 'live' in value

/** An attribute whose value is only known later: its spec (kind, schemes, range), checked again when evaluated. */
export interface LiveAttribute {
  name: string
  spec: AttributeSpec
  value: LiveValue
}

export type TemplateAction
  = | { action: 'setState', state: string, value: TemplateValue }
    | { action: 'toggleState', state: string }
    | { action: 'navigate', to: TemplateValue }
    | { action: 'submitForm', form: string }
    /** `page`: the page it is sent from, kept with the submission. */
    | { action: 'sendForm', form?: string, to: string, status: string, page?: string }
    | { action: 'searchSite', query: TemplateValue, results: string }
    /** `result`: the answer state that keeps what it answered; `status`: the text state that says how it went. */
    | { action: 'callRoute', plugin: string, route: string, method: RouteMethod, query: Record<string, TemplateValue>, body: Record<string, TemplateValue>, form?: true | string, result?: string, status?: string, idempotent?: true, repeat?: { every: number, while: TemplateValue, realtime?: true } }
    /** `tree`: the tree the island stands in, whose interaction of that id plays. */
    | { action: 'playInteraction', interaction: string, tree: string }
    /** `status`: the text state that says `copied` or `failed`. */
    | { action: 'copyText', text: TemplateValue, status?: string }
    /** A step of SHADE's own account routes (decision 0006): `status` says how it went, `user` keeps who is signed in. */
    | { action: 'account', step: AccountStep, status: string, user?: string, form?: string }
    | { action: 'listenSocket', plugin: string, path: string, socket: string, params: Record<string, TemplateValue>, then: TemplateAction[] }
    | { action: 'sendSocket', socket: string, type: string, data: Record<string, TemplateValue> }

export interface TemplateEvent {
  on: EventName
  key?: EventKey
  actions: TemplateAction[]
}

export interface TemplateElement extends Omit<ResolvedElement, 'children'> {
  children: TemplateNode[]
  live?: LiveAttribute[]
  events?: TemplateEvent[]
}

export type TemplateNode
  = | TemplateElement
    | ResolvedText
    | ResolvedIcon
    /** A text an expression gives later; `rich` when it may be a rich text document, and how much of one fits there. */
    | { kind: 'live-text', value: LiveValue, rich?: { mode: RichTextMode, links: boolean, headings: boolean } }
    | { kind: 'if', condition: LiveValue, then: TemplateNode[], else: TemplateNode[] }
    | { kind: 'each', source: LiveValue, item: string, index?: string, key: LiveValue, children: TemplateNode[], empty: TemplateNode[] }
    /**
     * A component's scope inside a live part: `capture` keeps the scope around it (for its slots' content, which
     * reads the names around the instance), `restore` goes back to one, `props` are its live properties.
     */
    | { kind: 'scope', capture?: number, restore?: number, props?: Record<string, LiveValue>, children: TemplateNode[] }
    | ResolvedServerIsland
    | ResolvedClientIsland
    /** Only outside islands, where nothing is live: a template never holds one. */
    | ResolvedCode
    /** Only outside client islands, likewise. */
    | ResolvedIcon

/** What `evaluateTemplate` needs of the page: its language and texts, as the server rendered it with. */
export interface RuntimeSettings {
  locale: string
  timeZone?: string
  /** The site's texts the island's expressions translate (only the keys they name, unless a key is computed). */
  translations?: Record<string, string>
}

/** The state types a client island declares. */
/**
 * A client island state's type: text, a number or on/off (`kept` in the visitor's browser when marked so), a list, or
 * what a plugin's route answered (`answer`: plain JSON, nothing until it has answered), or who is signed in
 * (`account`: `{ name, email }`, nothing while no one is).
 */
export type StateType = { type: 'text' | 'number' | 'boolean', kept?: true } | { type: 'list', items: 'text' | 'number' | 'boolean' | 'searchResult' } | { type: 'answer' } | { type: 'account' } | { type: 'socket' }

/**
 * What a client island needs to hydrate: its key, its state's first values and types, its template, and the page's
 * language. Plain JSON: the frameworks pass it to the browser their own way. It holds the fields its live
 * expressions read and nothing else of the entry, the site, the props or the loops around it, and never the visitor.
 */
export interface ClientIslandData extends RuntimeSettings {
  key: string
  state: Record<string, PlainValue>
  types: Record<string, StateType>
  template: TemplateNode[]
}

/** What a deferred server island renders from when its request comes (with the visitor). */
export interface ServerIslandPayload extends RuntimeSettings {
  key: string
  template: TemplateNode[]
  /** The visitor's fields its expressions read (`name`, `email`): the most the island's request needs to project. */
  visitorFields: string[]
}

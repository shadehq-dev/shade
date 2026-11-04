import {
  createRuntime,
  evaluate,
  ExpressionError,
  expressionParts,
  isRecord,
  LINK_SCHEMES,
  type Expression,
  type PlainValue,
  type Runtime
} from '@shadestack/expressions'
import { LOCAL_STYLE_ATTRIBUTE, localStyleKey } from '@shadestack/styles'
import {
  ACCOUNT_STEPS,
  attributeProblem,
  attributeSpec,
  BINDABLE_ATTRIBUTES,
  ClassId,
  embedProblem,
  eventTagProblem,
  holdsPassword,
  InteractionId,
  isEventAttribute,
  isVoid,
  LinkLiteral,
  LOAD_ACTIONS,
  migrateTree,
  NodeTree,
  placeInside,
  PluginName,
  propertyProblem,
  RoutePath,
  SourceLiteral,
  tagSpec,
  textIn,
  TOP,
  type Action,
  type ComponentInterface,
  type ComponentNode,
  type ElementNode,
  type EventHandler,
  type IslandNode,
  type JsonValue,
  type Place,
  type TreeNode,
  type Value
} from '@shadestack/tree'
import { addressOf, attributeValue, MEDIA_FILE_SCHEMES, mediaUrl, type AttributeContext, type LinkResolver, type MediaFile, type MediaResolver } from './attributes'
import { createIsland, fitsStateType } from './island'
import { limitError, RENDER_LIMITS, RenderLimitError, type RenderBudget } from './limits'
import { boundProperty } from './properties'
import {
  ISLAND_ATTRIBUTE,
  type AttributeValues,
  type ClientIslandData,
  type LiveAttribute,
  type LiveValue,
  type ResolvedCode,
  type ResolvedNode,
  type ServerIslandPayload,
  type StateType,
  type TemplateAction,
  type TemplateElement,
  type TemplateEvent,
  type TemplateNode,
  type TemplateValue
} from './resolved'
import { isRichText, richTextNodes, type RichTextMode } from './richtext'
import { sanitizeEmbed } from './sanitize'
import { evaluateTemplate, type TemplateIssue } from './template'
import { iconSvg } from './icons'
import { dialogMarkup, DIALOG_LEVELS, disclosureMarkup, isWidgetName, menuMarkup, navigationMarkup, skipLinkMarkup, tabsMarkup, WIDGETS, yearMarkup, type WidgetName, type WidgetPart } from './widgets'

/**
 * The attribute the interactions' runtime finds the elements it animates by (`@shadestack/interactions`'
 * `INTERACTION_ATTRIBUTE`, decision 0015), written as `<tree id>:<node id>` like a local style's key.
 */
export const INTERACTION_ATTRIBUTE = 'data-shade-interaction'

/*
 * The rendering core (decision 0017, editor plan B4): a stored tree, its components, the page's data and language in;
 * a resolved tree out (resolved.ts). Everything is decided here, on the server:
 * - **bindings** are evaluated with `@shadestack/expressions`' interpreter on one runtime per render; every URL place
 *   goes through the runtime's `url` with its own schemes, every attribute value through its spec (attributes.ts);
 * - **If/Else** keeps the branch that holds and drops the other (editor plan rule 2: removed, not hidden);
 * - **Each** repeats its children per item, of a list or a data source's items (fetched by the caller, decision
 *   0005), with the item and index in scope, and its `empty` branch without items;
 * - **component instances** render their component's tree with their properties (literal, bound, or the component's
 *   defaults), their slots' content (in the scope it was written in) and their variant's classes;
 * - **islands**: a server island with the visitor the caller passes (its allow-listed projection), or as a
 *   placeholder with a payload for later; a client island as a template with its first state, holding only the fields
 *   its live expressions read;
 * - **embeds** are sanitised into elements (sanitize.ts), **texts** chosen in the page's language;
 * - **edit mode** adds `data-shade-node` (and `data-shade-instance`) to every element, and nothing else.
 *
 * The stored tree is read again (migrated and its shape checked), and what the tree's save gate checked is checked
 * again where it matters for safety: tags and attributes from the allow-lists, never `on…`, URLs, embeds, events only
 * in client islands, the visitor only in server islands, state only in client islands. A failure shows nothing in
 * its place and is reported in `issues`, without the data's values (decision 0019).
 */

/** A component of the website plugin's library, as the caller gives it: its tree (as stored), interface and settings. */
export interface LibraryComponent {
  /** The component's own node tree, as stored (any schema version: it is migrated). */
  tree: unknown
  interface: ComponentInterface
  /** The id its tree's local styles are keyed by (decision 0015). Default `component:<name>`. */
  treeId?: string
  /** The value of each property an instance leaves unset (the property's empty value without one). */
  defaults?: Readonly<Record<string, JsonValue>>
  /** Each variant's classes for the component's top elements, and the defaults it changes. */
  variants?: Readonly<Record<string, { classes?: readonly string[], props?: Readonly<Record<string, JsonValue>> }>>
  /** The variant an instance without one gets. */
  defaultVariant?: string
}

export type { LinkResolver } from './attributes'

export interface RenderInput {
  /** The page's tree (or a layout part's), as stored. */
  tree: unknown
  /** The id its local styles are keyed by (decision 0015). Default `page`. */
  treeId?: string
  /**
   * What the ids SHADE's widgets give their parts start with (`shade:<idScope>:1`), so two renders on one document
   * (a header part and the page) never give the same id. Default `treeId`: give every part its own.
   */
  idScope?: string
  /** The components instances name, by name (the website plugin's library; `shade:` widgets are built in). */
  components?: Readonly<Record<string, LibraryComponent>>
  /**
   * The names of the frontend's code components (decision 0021): an instance naming one resolves to a `code` node,
   * which the framework package renders with the frontend's component of that name. A name the library has too is
   * refused, so the same tree never renders differently on two frontends.
   */
  codeComponents?: readonly string[]
  /** The page's own entry (an item template's item, decision 0013). */
  entry?: Record<string, PlainValue> | null
  /** The site's public settings. */
  site?: Record<string, PlainValue>
  /**
   * The page itself, as bindings read it (`page.languages`, `PAGE_TYPE` of `@shadestack/tree`, editor plan C5c);
   * `page.language` is always `locale`.
   */
  page?: Record<string, PlainValue>
  /** The page's id: what a form sent from it (`sendForm`) is kept with. */
  pageId?: string
  /**
   * The user's allow-listed projection, made by the caller on the server (editor plan rule 2), or null (the
   * default) for nobody. Read only inside server islands, with `signedIn` added (`visitorValue`: true for a
   * projection, false for nobody). A page rendered with a visitor is that visitor's: the result says so (`personal`)
   * and the packages send it with `Cache-Control: private, no-store`.
   */
  visitor?: Record<string, PlainValue> | null
  /**
   * How server islands render (decision 0017):
   * - `render` (default): now, with `visitor`;
   * - `defer`: as placeholders with a payload, rendered per request by `renderServerIsland` (Astro's `server:defer`).
   *   The payload holds what only some visitors may see (both branches of a condition on the visitor), so it is never
   *   part of the result's data: `serverIslandPayload(result, key)` reads it from the result object itself, and a
   *   result serialised into a framework's page data (or copied) carries none. Astro encrypts it as the island's props.
   * Edit mode always renders, for nobody.
   */
  serverIslands?: 'render' | 'defer'
  /** The items of a data source written in the tree or a component's `source` property (decision 0005); undefined for one that is gone. */
  sources?: (source: SourceLiteral) => readonly PlainValue[] | undefined
  /** The page's language and the site's default, for texts per language (decision 0005). */
  locale: string
  defaultLocale?: string
  /** The site's time zone, for dates. Default UTC. */
  timeZone?: string
  /** When the render happens, for this year (`shade:year`). Default the moment it runs. */
  now?: Date
  /** The site's texts in this language, for `translate`. */
  translations?: Readonly<Record<string, string>>
  media?: MediaResolver
  links?: LinkResolver
  /** Local styles by tree id, then node id (`StyleSheet['local']`, decision 0015): which nodes get `data-shade-style`. */
  localStyles?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  /**
   * The nodes interactions start from or animate, by tree id, then node id (`interactionNodes` of
   * `@shadestack/interactions`, decision 0015): they get `data-shade-interaction="<tree id>:<node id>"`, which the
   * interactions' runtime finds them by.
   */
  interactionNodes?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  /**
   * Edit mode: every element gets `data-shade-node` (and `data-shade-instance`), its `data-shade-style` key and its
   * `data-shade-interaction` key, so the editor's unsaved local styles apply and its interactions play on the canvas;
   * server islands render for nobody.
   */
  edit?: boolean
  /**
   * The tree is this library component's own, previewed alone (the website editor's canvas, editor plan C5): bindings
   * read `props` (its properties' values: defaults or samples), its slots show their fallbacks, and it can't hold an
   * instance of itself. Give `treeId` the component's (`component-<name>`) for its local styles.
   */
  component?: { name: string, props: Readonly<Record<string, PlainValue>> }
}

/** Ids of SHADE's widgets' parts: what `idScope` may hold. */
const ID_SCOPE = /^[A-Za-z0-9][\w.:-]{0,63}$/

export type RenderIssueCode
  = | 'structure' | 'tag' | 'attribute' | 'expression' | 'component' | 'recursion' | 'property' | 'slot' | 'island'
    | 'state' | 'event' | 'embed' | 'widget' | 'too-large' | 'too-deep'

/** One thing that was not rendered, and where: never the data's values (decision 0019). */
export interface RenderIssue {
  code: RenderIssueCode
  nodeId?: string
  /** The component instances around it, outermost first (`hero/button`). */
  instance?: string
  /** What of the node: `attributes.href`, `value`, `condition`, `source`, `props.title`. */
  place?: string
  /** The client island it is in, by key, for what failed in its first view. */
  island?: string
  /** For an expression: its error's code (`url`, `type`, `empty`…) and the part of the expression that failed. */
  error?: string
  path?: string
  /** A short reason in English, for issues that hold no data (an unknown tag, a recursion). */
  reason?: string
}

export interface RenderResult {
  nodes: ResolvedNode[]
  /** Every client island, as in `nodes`, in page order. */
  islands: ClientIslandData[]
  /** The style classes the elements carry (the CSS is `compileStyles`', linked once by the caller), sorted. */
  classes: string[]
  /** The local styles' keys written (`page:hero`), sorted. */
  localStyles: string[]
  /** The interactions' keys written (`page:hero`, outside edit mode), sorted: none means the page needs no runtime. */
  interactions: string[]
  /**
   * Whether the page holds something of the visitor: a server island rendered for a user. Then it is that
   * visitor's page and never for a shared cache: send it with `Cache-Control: private, no-store` (`cacheHeaders`).
   */
  personal: boolean
  issues: RenderIssue[]
}

/** Deferred server islands' payloads, by the result they were resolved in: never part of the result's own data. */
const PAYLOADS = new WeakMap<RenderResult, ReadonlyMap<string, ServerIslandPayload>>()

/**
 * The payload of a deferred server island (`serverIslands: 'defer'`) of the result it was resolved in, by the
 * island's key; undefined for any other object, a copy of the result or one that went through a framework's page
 * data, so a payload can't reach the browser by being serialised with the page.
 */
export function serverIslandPayload(result: RenderResult, key: string): ServerIslandPayload | undefined {
  return PAYLOADS.get(result)?.get(key)
}

/** The headers a page's response needs: `Cache-Control: private, no-store` for a page that is the visitor's own. */
export function cacheHeaders(result: Pick<RenderResult, 'personal'>): Record<string, string> {
  return result.personal ? { 'cache-control': 'private, no-store' } : {}
}

// The context of one place in the tree.

/** The tree being resolved: the page's, or a component instance's. */
interface Frame {
  treeId: string
  /** The instances around it, outermost first. */
  instance: readonly string[]
  /** Their components, to refuse a component inside itself. */
  chain: readonly string[]
  /** The instance's slot content, and the context it was written in. */
  slots?: { content: Readonly<Record<string, TreeNode[]>>, outer: Ctx }
  /** Classes for the instance's top elements (its variant's and its own). */
  top?: readonly string[]
}

interface IslandContext {
  render: 'server' | 'client'
  /** The tree the island stands in: only its elements answer events. */
  frame: Frame
  deferred: boolean
  states: Readonly<Record<string, StateType>>
  visitorFields: Set<string>
  /** The translation keys its live expressions name, or 'all' when one computes a key. */
  translations: Set<string> | 'all'
}

interface Ctx {
  frame: Frame
  /** Names whose values are known now. */
  values: Readonly<Record<string, unknown>>
  /** Names only known later (state, a live loop's item, a deferred server island's visitor). */
  live: ReadonlySet<string>
  /** The properties of the instance around that are live. */
  liveProps: ReadonlySet<string>
  /**
   * The properties the instance around leaves unset, with no default (decision 0016 point 3): one of them given on to an
   * inner instance as it is (`props.<name>`) counts as not given there, so the inner component's default applies.
   */
  unsetProps?: ReadonlySet<string> | undefined
  island: IslandContext | null
  /** Inside a live If or Each. */
  inLive: boolean
  /** The capture of the scope around the instance, inside a live part (for its slots). */
  capture?: number | undefined
  /** For islands' keys: the instances and loop items around. */
  path: readonly string[]
  /** An exclusive accordion's name, for the disclosures in it. */
  accordion?: string | undefined
  /** A tabs or menu widget gathering its parts. */
  collect?: WidgetPart[] | undefined
  /**
   * Where the output stands in the page, by the elements around it (the tree's nesting `Place`): what an embed and
   * rich text may give here, so a browser builds exactly what is given.
   */
  place: Place
}

const EMPTY_SET: ReadonlySet<string> = new Set()

/**
 * An instance's classes (its variant's, then its own) on the top elements of its component's own nodes (decision 0016
 * point 3): after each element's own classes; through If and Each; on a slot's fallback (the component's own content)
 * but never on what an instance puts in the slot (the outer tree's); on an island's top elements, not its wrapper; and
 * on an instance at the top as its own, so an inner instance's classes come before an outer one's.
 */
function withTopClasses(nodes: readonly TreeNode[], extra: readonly string[]): TreeNode[] {
  return nodes.map((node): TreeNode => {
    switch (node.type) {
      case 'element':
      case 'component': return { ...node, classes: [...new Set([...(node.classes ?? []), ...extra])] }
      case 'if': return { ...node, then: withTopClasses(node.then, extra), ...(node.else ? { else: withTopClasses(node.else, extra) } : {}) }
      case 'each': return { ...node, children: withTopClasses(node.children, extra), ...(node.empty ? { empty: withTopClasses(node.empty, extra) } : {}) }
      case 'slot': return node.fallback ? { ...node, fallback: withTopClasses(node.fallback, extra) } : node
      case 'island': return { ...node, children: withTopClasses(node.children, extra) }
      default: return node
    }
  })
}

/** The empty value of a property an instance and the component leave unset. */
function emptyValue(property: ComponentInterface['props'][string]): PlainValue {
  switch (property.type) {
    case 'text':
    case 'class': return ''
    case 'number': return 0
    case 'toggle': return false
    case 'choice': return property.choices?.[0] ?? ''
    default: return null
  }
}

/** Reads a stored tree: migrated to the current version and checked against the tree's strict shapes. */
function readStored(input: unknown): { ok: true, nodes: TreeNode[] } | { ok: false, reason: string } {
  const migrated = migrateTree(input)
  if (!migrated.ok) return { ok: false, reason: migrated.issues[0]?.message ?? 'The tree cannot be read' }
  const parsed = NodeTree.safeParse(migrated.tree)
  if (!parsed.success) return { ok: false, reason: 'The tree does not have the shape of a node tree' }
  return { ok: true, nodes: parsed.data.nodes }
}

/**
 * Resolves a page (see the top of this file). Never throws for a tree or data: what can't be rendered is left out
 * and reported. A render past the limits (limits.ts) gives no nodes and a `too-large` or `too-deep` issue.
 */
export function resolvePage(input: RenderInput): RenderResult {
  const issues: RenderIssue[] = []
  const classes = new Set<string>()
  const localStyles = new Set<string>()
  const interactions = new Set<string>()
  const islands: ClientIslandData[] = []
  const payloads = new Map<string, ServerIslandPayload>()
  let personal = false
  const done = (nodes: ResolvedNode[]): RenderResult => {
    const result: RenderResult = { nodes, islands, classes: [...classes].sort(), localStyles: [...localStyles].sort(), interactions: [...interactions].sort(), personal, issues }
    if (payloads.size) PAYLOADS.set(result, payloads)
    return result
  }

  let runtime: Runtime
  try {
    runtime = createRuntime({ locale: input.locale, ...(input.timeZone ? { timeZone: input.timeZone } : {}), ...(input.translations ? { translations: input.translations } : {}) })
  } catch {
    issues.push({ code: 'structure', reason: 'The locale or time zone is not one this runtime knows' })
    return done([])
  }
  const stored = readStored(input.tree)
  if (!stored.ok) {
    issues.push({ code: 'structure', reason: stored.reason })
    return done([])
  }

  const attributeContext: AttributeContext = { runtime, locale: input.locale, defaultLocale: input.defaultLocale, media: input.media, links: input.links }
  const components = new Map<string, { ok: true, nodes: TreeNode[] } | { ok: false, reason: string }>()
  let budget: number = RENDER_LIMITS.nodes
  let textBudget: number = RENDER_LIMITS.text
  let captures = 0
  let ids = 0
  const serverIslands = input.edit ? 'render' : input.serverIslands ?? 'render'
  // The widgets' ids, scoped to this render: a part's tree id unless the caller names one. Characters an id list
  // (`aria-controls`) can't hold become `-`.
  const givenScope = input.idScope ?? input.treeId ?? 'page'
  const idScope = ID_SCOPE.test(givenScope) ? givenScope : (givenScope.replace(/[^\w.:-]/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 64) || 'page')
  if (idScope !== givenScope) issues.push({ code: 'structure', reason: 'The id scope holds characters an id can\'t: they were replaced by -' })

  const where = (ctx: Ctx, nodeId: string | undefined): Pick<RenderIssue, 'nodeId' | 'instance'> => ({
    ...(nodeId ? { nodeId } : {}),
    ...(ctx.frame.instance.length ? { instance: ctx.frame.instance.join('/') } : {})
  })
  const report = (ctx: Ctx, nodeId: string | undefined, issue: Omit<RenderIssue, 'nodeId' | 'instance'>) => issues.push({ ...where(ctx, nodeId), ...issue })
  const failed = (ctx: Ctx, nodeId: string, place: string, error: unknown) => {
    if (error instanceof RenderLimitError) throw error
    if (!(error instanceof ExpressionError)) throw error
    report(ctx, nodeId, { code: 'expression', place, error: error.code, ...(error.path ? { path: error.path } : {}) })
  }
  const spend = () => {
    if (--budget < 0) throw limitError(`The page resolves to more than ${RENDER_LIMITS.nodes} nodes`)
  }
  const spendText = (text: string) => {
    textBudget -= text.length
    if (textBudget < 0) throw limitError(`The page gives more than ${RENDER_LIMITS.text} characters of text`)
  }
  /**
   * The text a value holds (its strings, and a little for everything else), spent from the same budget: what an
   * island's data carries to the browser (first state, the fields its live expressions read).
   */
  const spendValue = (value: unknown) => {
    const stack: unknown[] = [value]
    while (stack.length) {
      const next = stack.pop()
      if (typeof next === 'string') spendText(next)
      else {
        textBudget -= 1
        if (Array.isArray(next)) stack.push(...next)
        else if (isRecord(next)) for (const [key, inner] of Object.entries(next)) stack.push(key, inner)
      }
    }
    if (textBudget < 0) throw limitError(`The page gives more than ${RENDER_LIMITS.text} characters of text`)
  }

  // Expressions: decided now, or kept live.

  /** Whether the expression reads a name only known later. */
  const liveIn = (expression: Expression, ctx: Ctx): boolean => {
    if (!ctx.live.size && !ctx.liveProps.size) return false
    for (const { node } of expressionParts(expression)) {
      if (node.type !== 'path') continue
      if (ctx.live.has(node.root)) return true
      if (node.root === 'props' && ctx.liveProps.size && (node.keys.length === 0 || ctx.liveProps.has(node.keys[0]!))) return true
    }
    return false
  }

  /**
   * The values a live expression reads that are known now, projected to the fields it reads: `entry.title` gives
   * `{ entry: { title } }`, never the rest of the entry. Notes the visitor's fields and the translation keys an island
   * needs.
   */
  const projection = (expression: Expression, ctx: Ctx): Record<string, PlainValue> | undefined => {
    type Trie = Map<string, Trie> | 'all'
    const roots = new Map<string, Trie>()
    const add = (root: string, keys: readonly string[]) => {
      let trie = roots.get(root)
      if (trie === 'all') return
      if (!keys.length) {
        roots.set(root, 'all')
        return
      }
      if (!trie) roots.set(root, trie = new Map())
      let at: Map<string, Trie> = trie
      for (let index = 0; index < keys.length; index++) {
        const key = keys[index]!
        const next = at.get(key)
        if (next === 'all') return
        if (index === keys.length - 1) {
          at.set(key, 'all')
          return
        }
        if (!next) at.set(key, new Map())
        at = at.get(key) as Map<string, Trie>
      }
    }
    for (const { node } of expressionParts(expression)) {
      if (node.type === 'call' && node.name === 'translate' && ctx.island) {
        const key = node.args[0]
        if (ctx.island.translations !== 'all') {
          if (key?.type === 'literal' && typeof key.value === 'string') ctx.island.translations.add(key.value)
          else ctx.island.translations = 'all'
        }
      }
      if (node.type !== 'path') continue
      if (node.root === 'visitor' && ctx.island?.render === 'server') ctx.island.visitorFields.add(node.keys[0] ?? '*')
      if (ctx.live.has(node.root)) continue
      if (node.root === 'props' && ctx.liveProps.size) {
        if (node.keys.length && ctx.liveProps.has(node.keys[0]!)) continue
        if (!node.keys.length) {
          // All of props, the live ones aside: what is known of it.
          for (const name of Object.keys(isRecord(ctx.values.props) ? ctx.values.props : {})) add('props', [name])
          continue
        }
      }
      if (Object.hasOwn(ctx.values, node.root)) add(node.root, node.keys)
    }
    const pick = (value: unknown, trie: Trie): PlainValue => {
      if (trie === 'all' || !isRecord(value)) return value as PlainValue
      const out: Record<string, PlainValue> = {}
      for (const [key, inner] of trie) if (Object.hasOwn(value, key)) out[key] = pick(value[key], inner)
      return out
    }
    if (!roots.size) return undefined
    const out: Record<string, PlainValue> = {}
    for (const [root, trie] of roots) out[root] = pick(ctx.values[root], trie)
    return out
  }

  const liveValue = (expression: Expression, ctx: Ctx): LiveValue => {
    const projected = projection(expression, ctx)
    if (projected) spendValue(projected)
    return { live: expression, ...(projected ? { with: projected } : {}) }
  }

  type Resolved = { kind: 'static', value: unknown } | { kind: 'live', value: LiveValue } | { kind: 'failed' }

  /** A value now (a literal, or a binding evaluated), or live; a failure is reported. */
  const resolveValue = (value: Value<unknown>, ctx: Ctx, nodeId: string, place: string): Resolved => {
    if (value.kind === 'literal') return { kind: 'static', value: value.value }
    if (liveIn(value.expression, ctx)) return { kind: 'live', value: liveValue(value.expression, ctx) }
    try {
      return { kind: 'static', value: evaluate(value.expression, ctx.values, runtime) }
    } catch (error) {
      failed(ctx, nodeId, place, error)
      return { kind: 'failed' }
    }
  }

  /** A template value for an action's expression (a binding in all but name). */
  const templateValue = (expression: Expression, ctx: Ctx, nodeId: string, place: string): TemplateValue | null => {
    const resolved = resolveValue({ kind: 'binding', expression }, ctx, nodeId, place)
    if (resolved.kind === 'failed') return null
    return resolved.kind === 'live' ? resolved.value : { value: resolved.value as PlainValue }
  }

  // Markers and classes.

  const marks = (ctx: Ctx, nodeId: string): AttributeValues => {
    if (!input.edit) return {}
    return { 'data-shade-node': nodeId, ...(ctx.frame.instance.length ? { 'data-shade-instance': ctx.frame.instance.join('/') } : {}) }
  }
  // A colon no id in a tree or an embed can hold, so a widget's ids never meet one an editor gave; the scope keeps
  // two renders on one page (a header part and the page) apart.
  const nextId = () => `shade:${idScope}:${++ids}`

  /** Whether `value` gives on, as it is, a property the instance around leaves unset (`props.<name>`). */
  const passesOnUnset = (value: Value<JsonValue>, ctx: Ctx): boolean => {
    if (value.kind !== 'binding' || !ctx.unsetProps?.size) return false
    const expression = value.expression as { type?: unknown, root?: unknown, keys?: unknown }
    return expression.type === 'path' && expression.root === 'props' && Array.isArray(expression.keys) && expression.keys.length === 1
      && typeof expression.keys[0] === 'string' && ctx.unsetProps.has(expression.keys[0])
  }

  // Nodes.

  const resolveNodes = (nodes: readonly TreeNode[], ctx: Ctx): TemplateNode[] => {
    const out: TemplateNode[] = []
    for (const node of nodes) out.push(...resolveNode(node, ctx))
    return out
  }

  const resolveNode = (node: TreeNode, ctx: Ctx): TemplateNode[] => {
    spend()
    switch (node.type) {
      case 'text': return resolveText(node.value, ctx, node.id)
      case 'element': return resolveElement(node, ctx)
      case 'if': return resolveIf(node, ctx)
      case 'each': return resolveEach(node, ctx)
      case 'component': return resolveComponent(node, ctx)
      case 'slot': {
        const slots = ctx.frame.slots
        if (!slots) {
          report(ctx, node.id, { code: 'slot', reason: 'A slot stands only in a component\'s tree' })
          return []
        }
        const content = Object.hasOwn(slots.content, node.name) ? slots.content[node.name]! : []
        if (!content.length) return resolveNodes(node.fallback ?? [], ctx)
        // The slot's content reads the names around the instance; it stands in this island, if any.
        const outer: Ctx = { ...slots.outer, island: slots.outer.island ?? ctx.island, inLive: ctx.inLive || slots.outer.inLive, path: ctx.path, place: ctx.place }
        const resolved = resolveNodes(content, outer)
        return ctx.capture !== undefined ? [{ kind: 'scope', restore: ctx.capture, children: resolved }] : resolved
      }
      case 'island': return resolveIsland(node, ctx)
      case 'embed': return resolveEmbed(node, ctx)
    }
  }

  /** How much of a rich text document fits where the output stands (richtext.ts). */
  const richAt = (place: Place): { mode: RichTextMode, links: boolean, headings: boolean } => ({
    mode: place.content === 'flow' ? 'block' : place.content === 'phrasing' ? 'inline' : 'text',
    links: !place.noInteractive && !place.forbidden.has('a'),
    headings: !place.forbidden.has('h2')
  })

  const resolveText = (value: Value<Record<string, string>>, ctx: Ctx, nodeId: string): TemplateNode[] => {
    if (value.kind === 'literal') {
      const text = textIn(value.value, input.locale, input.defaultLocale)
      spendText(text)
      return text ? [{ kind: 'text', text }] : []
    }
    const resolved = resolveValue(value, ctx, nodeId, 'value')
    if (resolved.kind === 'failed') return []
    if (resolved.kind === 'live') return [{ kind: 'live-text', value: resolved.value, rich: richAt(ctx.place) }]
    if (resolved.value === null || resolved.value === undefined) return []
    if (isRichText(resolved.value)) {
      // A rich text document, from its schema's nodes and marks, as much of it as may stand here.
      const nodes = richTextNodes(resolved.value, {
        ...richAt(ctx.place),
        runtime,
        spend: (text) => {
          spend()
          if (text !== undefined) spendText(text)
        }
      })
      const mark = marks(ctx, nodeId)
      return Object.keys(mark).length ? nodes.map(child => child.kind === 'element' ? { ...child, attributes: { ...child.attributes, ...mark } } : child) : nodes
    }
    if (typeof resolved.value !== 'string') {
      report(ctx, nodeId, { code: 'expression', place: 'value', error: 'type', reason: 'A text is needed here' })
      return []
    }
    spendText(resolved.value)
    return resolved.value ? [{ kind: 'text', text: resolved.value }] : []
  }

  /** The sources of a media library image: its own format's sizes, and each other format's (avif before webp). */
  const imageSources = (url: string, file: MediaFile): { own: string[], formats: [string, string[]][] } => {
    const own: string[] = []
    const formats = new Map<string, string[]>()
    for (const variant of file.variants ?? []) {
      try {
        const address = runtime.url(variant.url, MEDIA_FILE_SCHEMES)
        if (!address || address.includes(',') || !Number.isInteger(variant.width) || variant.width <= 0) continue
        const candidate = `${address} ${variant.width}w`
        const type = variant.type
        if (type !== undefined && (typeof type !== 'string' || !/^image\/[a-z0-9.+-]{1,40}$/.test(type))) continue
        if (!type || type === file.type) own.push(candidate)
        else formats.set(type, [...formats.get(type) ?? [], candidate])
      } catch {
        // An address the media library shouldn't give: that size is left out.
      }
    }
    // The original as the largest of its own format, when the others are in `srcset` too.
    if (own.length && Number.isInteger(file.width) && file.width! > 0 && !url.includes(',')) own.push(`${url} ${file.width}w`)
    const rank = (type: string) => (type === 'image/avif' ? 0 : type === 'image/webp' ? 1 : 2)
    return { own, formats: [...formats].sort(([a], [b]) => rank(a) - rank(b)) }
  }

  const resolveElement = (node: ElementNode, ctx: Ctx): TemplateNode[] => {
    if (!tagSpec(node.tag)) {
      report(ctx, node.id, { code: 'tag', reason: `<${node.tag}> is not an allowed tag` })
      return []
    }
    const attributes: AttributeValues = {}
    const live: LiveAttribute[] = []
    let image: { url: string, file: MediaFile } | null = null
    for (const [name, value] of Object.entries(node.attributes ?? {})) {
      const spec = attributeSpec(node.tag, name)
      if (!spec || isEventAttribute(name)) {
        report(ctx, node.id, { code: 'attribute', place: `attributes.${name}`, reason: `<${node.tag}> does not take ${name}` })
        continue
      }
      if (value.kind === 'binding' && !BINDABLE_ATTRIBUTES.has(spec.kind)) {
        report(ctx, node.id, { code: 'attribute', place: `attributes.${name}`, reason: `${name} takes a literal only` })
        continue
      }
      const resolved = resolveValue(value, ctx, node.id, `attributes.${name}`)
      if (resolved.kind === 'failed') continue
      if (resolved.kind === 'live') {
        live.push({ name, spec, value: resolved.value })
        continue
      }
      try {
        if (value.kind === 'literal') {
          // What the save gate checked, again: this tree may never have passed it.
          const problem = attributeProblem(spec, resolved.value)
          if (problem) throw new ExpressionError(spec.kind === 'url' || spec.kind === 'image' ? 'url' : 'type', `The attribute ${problem}`)
        }
        if (spec.kind === 'image' && isRecord(resolved.value) && typeof resolved.value.mediaId === 'string') {
          image = mediaUrl({ mediaId: resolved.value.mediaId }, attributeContext)
          attributes[name] = image.url
          spendText(image.url)
          continue
        }
        const written = attributeValue(spec, resolved.value, attributeContext, value.kind === 'literal')
        if (written !== null) attributes[name] = written
        if (typeof written === 'string') spendText(written)
      } catch (error) {
        failed(ctx, node.id, `attributes.${name}`, error)
      }
    }
    // A password field stands only in a client island, where the account action sends its form (the save gate
    // checked it; this tree may never have passed it). Its form posts, so one sent before the island's script runs
    // never puts the password in the address.
    if (node.tag === 'input' && attributes.type === 'password' && ctx.island?.render !== 'client') {
      report(ctx, node.id, { code: 'attribute', place: 'attributes.type', reason: 'A password field stands only in an interactive part' })
      return []
    }
    if (node.tag === 'form' && holdsPassword(node)) attributes.method = 'post'
    let picture: [string, string[]][] = []
    if (node.tag === 'img' && image) {
      // From the media library: the other sizes and formats, the dimensions, lazy loading, the alt text it has.
      const sources = imageSources(image.url, image.file)
      picture = sources.formats
      if (sources.own.length) {
        attributes.srcset = sources.own.join(', ')
        attributes.sizes ??= '100vw'
        spendText(attributes.srcset)
      }
      if (attributes.width === undefined && Number.isInteger(image.file.width) && image.file.width! > 0) attributes.width = String(image.file.width)
      if (attributes.height === undefined && Number.isInteger(image.file.height) && image.file.height! > 0) attributes.height = String(image.file.height)
      if (attributes.alt === undefined && typeof image.file.alt === 'string' && image.file.alt) {
        attributes.alt = image.file.alt
        spendText(image.file.alt)
      }
      if (attributes.loading === undefined) attributes.loading = 'lazy'
    }
    if (node.tag === 'img' && attributes.alt === undefined && !live.some(attribute => attribute.name === 'alt')) {
      // Alt text is required; an empty one (`alt=""`) marks an image as decorative. Without either, the image is
      // written as decorative, so a screen reader never reads out its file name, and the editor is told.
      report(ctx, node.id, { code: 'attribute', place: 'attributes.alt', reason: 'An image needs alt text, or an empty one when it is decorative' })
      attributes.alt = ''
    }
    const own = (node.classes ?? []).filter(name => ClassId.safeParse(name).success)
    for (const name of own) classes.add(name)
    if (own.length) attributes.class = own.join(' ')
    const styled = input.localStyles
    if (styled && Object.hasOwn(styled, ctx.frame.treeId) && Object.hasOwn(styled[ctx.frame.treeId]!, node.id)) {
      const key = localStyleKey(ctx.frame.treeId, node.id)
      attributes[LOCAL_STYLE_ATTRIBUTE] = key
      localStyles.add(key)
    } else if (input.edit) {
      // In the editor every element can take local styles before they are saved (editor plan C3).
      attributes[LOCAL_STYLE_ATTRIBUTE] = localStyleKey(ctx.frame.treeId, node.id)
    }
    const animated = input.interactionNodes
    if (animated && Object.hasOwn(animated, ctx.frame.treeId) && Object.hasOwn(animated[ctx.frame.treeId]!, node.id)) {
      const key = localStyleKey(ctx.frame.treeId, node.id)
      attributes[INTERACTION_ATTRIBUTE] = key
      interactions.add(key)
    } else if (input.edit) {
      // In the editor every element can be animated before its interactions are saved (editor plan C7).
      attributes[INTERACTION_ATTRIBUTE] = localStyleKey(ctx.frame.treeId, node.id)
    }
    const mark = marks(ctx, node.id)
    Object.assign(attributes, mark)

    const events = node.events?.length ? resolveEvents(node, ctx) : undefined
    const inner: Ctx = { ...ctx, place: placeInside(ctx.place, node, 'children') }
    const element: TemplateElement = {
      kind: 'element',
      tag: node.tag,
      attributes,
      children: isVoid(node.tag) ? [] : resolveNodes(node.children ?? [], inner),
      ...(live.length ? { live } : {}),
      ...(events?.length ? { events } : {})
    }
    if (!picture.length) return [element]
    // Other formats of a media library image: a `<picture>` with a source per format, the image itself last.
    const sizes = typeof attributes.sizes === 'string' ? attributes.sizes : '100vw'
    return [{
      kind: 'element',
      tag: 'picture',
      attributes: { ...mark },
      children: [
        ...picture.map(([type, candidates]): TemplateNode => {
          spend()
          const srcset = candidates.join(', ')
          spendText(srcset)
          return { kind: 'element', tag: 'source', attributes: { type, srcset, sizes }, children: [] }
        }),
        element
      ]
    }]
  }

  const resolveEvents = (node: ElementNode, ctx: Ctx): TemplateEvent[] => {
    const island = ctx.island
    if (!island || island.render !== 'client' || island.frame !== ctx.frame) {
      report(ctx, node.id, { code: 'event', reason: 'Events are answered only inside a client island of the same tree' })
      return []
    }
    const out: TemplateEvent[] = []
    const withEvent: Ctx = { ...ctx, live: new Set([...ctx.live, 'event']) }
    for (const handler of node.events!) {
      const problem = eventTagProblem(node.tag, handler.on)
      if (problem) {
        report(ctx, node.id, { code: 'event', reason: problem })
        continue
      }
      const actions = resolveActions(handler, node.id, withEvent, island)
      if (actions) out.push({ on: handler.on, ...(handler.key ? { key: handler.key } : {}), actions })
    }
    return out
  }

  /** An event's actions, or null when one can't run (then none of them do). */
  const resolveActions = (handler: EventHandler, nodeId: string, ctx: Ctx, island: IslandContext): TemplateAction[] | null => {
    const out: TemplateAction[] = []
    const refuse = (reason: string) => {
      report(ctx, nodeId, { code: 'event', place: `events.${handler.on}`, reason })
      return null
    }
    for (const action of handler.actions as Action[]) {
      const name = action.action === 'callRoute' ? `callRoute ${action.method}` : action.action === 'account' ? `account ${action.step}` : action.action
      if (handler.on === 'load' && !LOAD_ACTIONS.has(name)) return refuse(`${name} can't run when the island loads`)
      switch (action.action) {
        case 'setState': {
          if (!Object.hasOwn(island.states, action.state)) return refuse(`There is no state ${action.state}`)
          if (island.states[action.state]!.type === 'answer') return refuse(`${action.state} keeps a route's answer`)
          if (island.states[action.state]!.type === 'account') return refuse(`${action.state} keeps who is signed in`)
          const value = templateValue(action.value, ctx, nodeId, `events.${handler.on}`)
          if (!value) return null
          out.push({ action: 'setState', state: action.state, value })
          break
        }
        case 'toggleState': {
          if (!Object.hasOwn(island.states, action.state) || island.states[action.state]!.type !== 'boolean') return refuse(`There is no on/off state ${action.state}`)
          out.push(action)
          break
        }
        case 'navigate': {
          if (action.to.kind === 'literal') {
            try {
              if (!runtime.url(action.to.value, LINK_SCHEMES)) return refuse('A link needs an address')
            } catch {
              return refuse('The address is not allowed')
            }
            out.push({ action: 'navigate', to: { value: action.to.value } })
            break
          }
          const to = templateValue(action.to.expression, ctx, nodeId, `events.${handler.on}`)
          if (!to) return null
          if ('value' in to && isRecord(to.value)) {
            // A link field's value known now: its address, resolved here (the browser can't resolve an entry's).
            try {
              const address = runtime.url(addressOf(to.value, attributeContext), LINK_SCHEMES)
              if (!address) return refuse('A link needs an address')
              out.push({ action: 'navigate', to: { value: address } })
            } catch {
              return refuse('The address is not allowed')
            }
            break
          }
          out.push({ action: 'navigate', to })
          break
        }
        case 'submitForm':
          out.push(action)
          break
        case 'sendForm': {
          if (!Object.hasOwn(island.states, action.status) || island.states[action.status]!.type !== 'text') return refuse(`There is no text state ${action.status}`)
          out.push({ action: 'sendForm', ...(action.form !== undefined ? { form: action.form } : {}), to: action.to, status: action.status, ...(input.pageId ? { page: input.pageId } : {}) })
          break
        }
        case 'searchSite': {
          const results = Object.hasOwn(island.states, action.results) ? island.states[action.results] : undefined
          if (results?.type !== 'list' || results.items !== 'searchResult') return refuse(`There is no list of search results ${action.results}`)
          const query = templateValue(action.query, ctx, nodeId, `events.${handler.on}`)
          if (!query) return null
          out.push({ action: 'searchSite', query, results: action.results })
          break
        }
        case 'callRoute': {
          if (!PluginName.safeParse(action.plugin).success || !RoutePath.safeParse(action.route).success) return refuse('The route is not a plugin\'s visitor route')
          const typeOf = (name: string) => Object.hasOwn(island.states, name) ? island.states[name]!.type : undefined
          if (action.result !== undefined && typeOf(action.result) !== 'answer') return refuse(`There is no answer state ${action.result}`)
          if (action.status !== undefined && typeOf(action.status) !== 'text') return refuse(`There is no text state ${action.status}`)
          let repeat: { every: number, while: TemplateValue, live?: true } | undefined
          if (action.repeat) {
            const condition = templateValue(action.repeat.while, ctx, nodeId, `events.${handler.on}`)
            if (!condition) return null
            repeat = { every: action.repeat.every, while: condition, ...(action.repeat.live ? { live: true as const } : {}) }
          }
          const query: Record<string, TemplateValue> = {}
          const body: Record<string, TemplateValue> = {}
          for (const [into, fields] of [[query, action.query], [body, action.body]] as const) {
            for (const [field, expression] of Object.entries(fields ?? {})) {
              const value = templateValue(expression, ctx, nodeId, `events.${handler.on}`)
              if (!value) return null
              into[field] = value
            }
          }
          out.push({
            action: 'callRoute',
            plugin: action.plugin,
            route: action.route,
            method: action.method,
            query,
            body,
            ...(action.form !== undefined ? { form: action.form } : {}),
            ...(action.idempotent ? { idempotent: true as const } : {}),
            ...(repeat ? { repeat } : {}),
            ...(action.result !== undefined ? { result: action.result } : {}),
            ...(action.status !== undefined ? { status: action.status } : {})
          })
          break
        }
        case 'account': {
          const typeOf = (state: string) => Object.hasOwn(island.states, state) ? island.states[state]!.type : undefined
          if (!(ACCOUNT_STEPS as readonly string[]).includes(action.step)) return refuse('There is no such account step')
          if (typeOf(action.status) !== 'text') return refuse(`There is no text state ${action.status}`)
          if (action.user !== undefined && typeOf(action.user) !== 'account') return refuse(`There is no account state ${action.user}`)
          out.push({
            action: 'account',
            step: action.step,
            status: action.status,
            ...(action.user !== undefined ? { user: action.user } : {}),
            ...(action.form !== undefined ? { form: action.form } : {})
          })
          break
        }
        case 'playInteraction':
          if (!InteractionId.safeParse(action.interaction).success) return refuse('The interaction is not known')
          // Its tree, so the runtime plays this tree's interaction of that name (a component's may share it).
          out.push({ action: 'playInteraction', interaction: action.interaction, tree: ctx.frame.treeId })
          break
      }
    }
    return out
  }

  const resolveIf = (node: TreeNode & { type: 'if' }, ctx: Ctx): TemplateNode[] => {
    const condition = resolveValue(node.condition, ctx, node.id, 'condition')
    if (condition.kind === 'failed') return []
    if (condition.kind === 'live') {
      const inner: Ctx = { ...ctx, inLive: true }
      return [{ kind: 'if', condition: condition.value, then: resolveNodes(node.then, inner), else: resolveNodes(node.else ?? [], inner) }]
    }
    if (typeof condition.value !== 'boolean') {
      report(ctx, node.id, { code: 'expression', place: 'condition', error: condition.value === null ? 'empty' : 'type', reason: 'A condition is on or off' })
      return []
    }
    // The branch that doesn't hold is never rendered (editor plan rule 2).
    return resolveNodes(condition.value ? node.then : node.else ?? [], ctx)
  }

  const resolveEach = (node: TreeNode & { type: 'each' }, ctx: Ctx): TemplateNode[] => {
    const source = resolveValue(node.source, ctx, node.id, 'source')
    if (source.kind === 'failed') return []
    if (source.kind === 'live') {
      const inner: Ctx = { ...ctx, inLive: true, live: new Set([...ctx.live, node.item, ...(node.index ? [node.index] : [])]) }
      return [{
        kind: 'each',
        source: source.value,
        item: node.item,
        ...(node.index ? { index: node.index } : {}),
        key: liveValue(node.key, inner),
        children: resolveNodes(node.children, inner),
        empty: resolveNodes(node.empty ?? [], { ...ctx, inLive: true })
      }]
    }
    let items: readonly unknown[] | undefined
    const value = source.value
    if (Array.isArray(value)) {
      items = value
    } else if (value === null || value === undefined) {
      items = []
    } else {
      const literal = SourceLiteral.safeParse(value)
      if (!literal.success) {
        report(ctx, node.id, { code: 'expression', place: 'source', error: 'type', reason: 'A loop goes over a list or a data source' })
        return []
      }
      // A source that is gone gives no items: the empty branch shows (decision 0014).
      items = input.sources?.(literal.data) ?? []
    }
    if (!Array.isArray(items)) {
      report(ctx, node.id, { code: 'expression', place: 'source', error: 'data', reason: 'A data source gives a list of items' })
      return []
    }
    if (items.length > RENDER_LIMITS.items) {
      report(ctx, node.id, { code: 'too-large', place: 'source', reason: `A loop renders at most ${RENDER_LIMITS.items} items` })
      return []
    }
    if (!items.length) return resolveNodes(node.empty ?? [], ctx)
    const out: TemplateNode[] = []
    const seen = new Set<string>()
    const live = ctx.live.has(node.item) || (node.index !== undefined && ctx.live.has(node.index))
      ? new Set([...ctx.live].filter(name => name !== node.item && name !== node.index))
      : ctx.live
    items.forEach((item, index) => {
      const values = { ...ctx.values, [node.item]: item, ...(node.index ? { [node.index]: index } : {}) }
      const inner: Ctx = { ...ctx, values, live }
      let key = `#${index}`
      try {
        const given = evaluate(node.key, values, runtime)
        if (typeof given === 'string' || typeof given === 'number') key = String(given)
        else report(ctx, node.id, { code: 'expression', place: 'key', error: 'type', reason: 'A key is text or a number' })
      } catch (error) {
        failed(ctx, node.id, 'key', error)
      }
      if (seen.has(key)) {
        report(ctx, node.id, { code: 'expression', place: 'key', error: 'data', reason: 'Two items have the same key' })
        key = `${key}#${index}`
      }
      seen.add(key)
      out.push(...resolveNodes(node.children, { ...inner, path: [...ctx.path, `${node.id}[${key}]`] }))
    })
    return out
  }

  // Components and widgets.

  /** An instance's properties: known now, or live; with the component's defaults for those it leaves unset. */
  const resolveProps = (node: ComponentNode, ui: ComponentInterface, defaults: Readonly<Record<string, JsonValue>>, ctx: Ctx): { values: Record<string, unknown>, live: Record<string, LiveValue>, unset: Set<string> } => {
    const values: Record<string, unknown> = {}
    const live: Record<string, LiveValue> = {}
    const unset = new Set<string>()
    for (const name of Object.keys(node.props ?? {})) {
      if (!Object.hasOwn(ui.props, name)) report(ctx, node.id, { code: 'property', place: `props.${name}`, reason: `The component has no property ${name}` })
    }
    for (const [name, property] of Object.entries(ui.props)) {
      const written = node.props && Object.hasOwn(node.props, name) ? node.props[name]! : undefined
      // An unset property of the instance around, given on as it is: not given here either.
      const given = written && passesOnUnset(written, ctx) ? undefined : written
      const translatable = (property.type === 'text' || property.type === 'richtext') && property.translatable !== false
      const literal = (value: JsonValue, place: string): unknown => {
        const problem = propertyProblem(property, value)
        if (problem) {
          report(ctx, node.id, { code: 'property', place, reason: `${name} ${problem}` })
          return emptyValue(property)
        }
        if (!translatable || !isRecord(value)) return value
        return property.type === 'text'
          ? textIn(value as Record<string, string>, input.locale, input.defaultLocale)
          : (Object.hasOwn(value, input.locale) ? value[input.locale] : input.defaultLocale && Object.hasOwn(value, input.defaultLocale) ? value[input.defaultLocale] : null) ?? null
      }
      if (given?.kind === 'binding') {
        const resolved = resolveValue(given, ctx, node.id, `props.${name}`)
        if (resolved.kind === 'live') {
          live[name] = resolved.value
          continue
        }
        if (resolved.kind === 'failed') {
          values[name] = emptyValue(property)
          continue
        }
        // What the binding gave, held to the property's type (properties.ts): an entry, a data source or a tree past
        // the save gate may give anything, and a widget builds its markup from its properties.
        const checked = boundProperty(property, resolved.value)
        if (!checked.ok) report(ctx, node.id, { code: 'property', place: `props.${name}`, reason: `${name} ${checked.problem}` })
        values[name] = checked.ok ? checked.value ?? emptyValue(property) : emptyValue(property)
        continue
      }
      if (given) {
        values[name] = literal(given.value, `props.${name}`)
        continue
      }
      if (Object.hasOwn(defaults, name)) values[name] = literal(defaults[name]!, `defaults.${name}`)
      else {
        values[name] = emptyValue(property)
        unset.add(name)
      }
    }
    return { values, live, unset }
  }

  /**
   * A code component (decision 0021): its properties now (a binding evaluated, never live), its slots' content
   * resolved here. Only outside islands and live parts, since the frontend renders it on the server.
   */
  const resolveCode = (node: ComponentNode, ctx: Ctx): TemplateNode[] => {
    if (ctx.island || ctx.inLive) {
      report(ctx, node.id, { code: 'component', reason: `${node.component} is a code component: it renders on the server, never in an island or a part that changes in the browser` })
      return []
    }
    if (node.classes?.length) report(ctx, node.id, { code: 'property', place: 'classes', reason: `${node.component} is a code component, which takes no classes` })
    const props: Record<string, PlainValue> = {}
    for (const [name, value] of Object.entries(node.props ?? {})) {
      const resolved = resolveValue(value, ctx, node.id, `props.${name}`)
      if (resolved.kind !== 'static') continue
      spendValue(resolved.value)
      props[name] = resolved.value as PlainValue
    }
    const slots: Record<string, ResolvedNode[]> = {}
    // Outside islands nothing is live, so each slot's content is plain resolved nodes.
    for (const [name, content] of Object.entries(node.slots ?? {})) slots[name] = resolveNodes(content, ctx) as ResolvedNode[]
    const resolved: ResolvedCode = { kind: 'code', name: node.component, nodeId: node.id, ...(node.variant !== undefined ? { variant: node.variant } : {}), props, slots, attributes: marks(ctx, node.id) }
    return [resolved]
  }

  const resolveComponent = (node: ComponentNode, ctx: Ctx): TemplateNode[] => {
    if (isWidgetName(node.component)) return resolveWidget(node, ctx)
    const library = input.components
    const component = library && Object.hasOwn(library, node.component) ? library[node.component]! : undefined
    const code = input.codeComponents?.includes(node.component) === true
    if (component && code) {
      report(ctx, node.id, { code: 'component', reason: `${node.component} is both a component of the library and a code component` })
      return []
    }
    if (code) return resolveCode(node, ctx)
    if (!component) {
      report(ctx, node.id, { code: 'component', reason: `There is no component ${node.component}` })
      return []
    }
    if (ctx.frame.chain.includes(node.component)) {
      report(ctx, node.id, { code: 'recursion', reason: `${node.component} places itself` })
      return []
    }
    if (ctx.frame.chain.length >= RENDER_LIMITS.instances) {
      report(ctx, node.id, { code: 'too-deep', reason: `Components nest at most ${RENDER_LIMITS.instances} deep` })
      return []
    }
    let stored = components.get(node.component)
    if (!stored) components.set(node.component, stored = readStored(component.tree))
    if (!stored.ok) {
      report(ctx, node.id, { code: 'component', reason: `The tree of ${node.component} can't be read: ${stored.reason}` })
      return []
    }
    const variants = component.variants ?? {}
    let variantName = node.variant ?? component.defaultVariant
    if (variantName !== undefined && (!Object.hasOwn(variants, variantName) || (component.interface.variants && !component.interface.variants.includes(variantName)))) {
      report(ctx, node.id, { code: 'property', place: 'variant', reason: `${node.component} has no variant ${variantName}` })
      variantName = undefined
    }
    const variant = variantName !== undefined ? variants[variantName]! : undefined
    const props = resolveProps(node, component.interface, { ...component.defaults, ...variant?.props }, ctx)
    const top = [...(variant?.classes ?? []), ...(node.classes ?? [])].filter(name => ClassId.safeParse(name).success)
    const liveProps = new Set(Object.keys(props.live))
    const needsScope = ctx.island !== null && (liveProps.size > 0 || ctx.live.size > 0 || ctx.liveProps.size > 0)
    const capture = needsScope ? ++captures : undefined
    const frame: Frame = {
      treeId: component.treeId ?? `component:${node.component}`,
      instance: [...ctx.frame.instance, node.id],
      chain: [...ctx.frame.chain, node.component],
      slots: { content: node.slots ?? {}, outer: ctx },
      top
    }
    const inner: Ctx = {
      frame,
      values: { ...(Object.hasOwn(ctx.values, 'entry') ? { entry: ctx.values.entry } : {}), ...(Object.hasOwn(ctx.values, 'site') ? { site: ctx.values.site } : {}), ...(Object.hasOwn(ctx.values, 'page') ? { page: ctx.values.page } : {}), props: props.values },
      live: EMPTY_SET,
      liveProps,
      unsetProps: props.unset,
      island: ctx.island,
      inLive: ctx.inLive,
      capture,
      path: [...ctx.path, node.id],
      place: ctx.place
    }
    // The instance's classes on its component's top elements, before resolving (decision 0016 point 3): its slots'
    // content is the outer tree's and goes without them.
    const resolved = resolveNodes(top.length ? withTopClasses(stored.nodes, top) : stored.nodes, inner)
    if (capture === undefined) return resolved
    return [{ kind: 'scope', capture, ...(liveProps.size ? { props: props.live } : {}), children: resolved }]
  }

  /** A text property as nodes: a widget's label. */
  const labelNodes = (value: unknown, live: LiveValue | undefined): TemplateNode[] => {
    if (live) return [{ kind: 'live-text', value: live }]
    if (typeof value !== 'string' || !value) return []
    spendText(value)
    return [{ kind: 'text', text: value }]
  }

  /** The place inside a widget's own elements (`details` then `div`), for its slots' content. */
  const insideTags = (place: Place, tags: readonly string[]): Place =>
    tags.reduce((at, tag) => placeInside(at, { id: 'widget', type: 'element', tag } as TreeNode, 'children'), place)

  const resolveWidget = (node: ComponentNode, ctx: Ctx): TemplateNode[] => {
    const name = node.component as WidgetName
    const ui = Object.hasOwn(WIDGETS, name) ? WIDGETS[name] : undefined
    if (!ui) {
      report(ctx, node.id, { code: 'component', reason: `There is no widget ${node.component}` })
      return []
    }
    const { values, live } = resolveProps(node, ui, {}, ctx)
    // A slot's content stands inside the widget's own elements (a `div` in a `details`, in a `dialog`, a tab's panel).
    const container: Record<string, readonly string[]> = { 'shade:disclosure': ['details', 'div'], 'shade:accordion': ['div'], 'shade:dialog': ['dialog', 'div'], 'shade:tab': ['div'], 'shade:navigation': ['nav', 'div'] }
    const slotPlace = insideTags(ctx.place, Object.hasOwn(container, name) ? container[name]! : [])
    const slot = (slotName: string, inner: Partial<Ctx> = {}) => resolveNodes(node.slots && Object.hasOwn(node.slots, slotName) ? node.slots[slotName]! : [], { ...ctx, accordion: undefined, collect: undefined, place: slotPlace, ...inner })
    const nodeMarks = marks(ctx, node.id)
    const needsId = name === 'shade:dialog' || name === 'shade:tabs' || name === 'shade:menu' || name === 'shade:navigation'
    if (needsId && ctx.inLive) {
      report(ctx, node.id, { code: 'widget', reason: `${name} can't stand in a part that repeats or changes in the browser` })
      return []
    }
    if (Object.keys(live).length && name !== 'shade:disclosure' && name !== 'shade:dialog' && name !== 'shade:tab' && name !== 'shade:menu-item' && name !== 'shade:skip-link') {
      report(ctx, node.id, { code: 'widget', reason: `${name}'s properties are fixed when it renders` })
    }
    const label = (prop: string) => labelNodes(values[prop], live[prop])
    switch (name) {
      case 'shade:disclosure':
        if (live.open) report(ctx, node.id, { code: 'widget', place: 'props.open', reason: 'Whether a disclosure starts open is fixed when it renders' })
        return [disclosureMarkup(nodeMarks, label('summary'), slot('content'), values.open === true, ctx.accordion)]
      case 'shade:accordion':
        return [{ kind: 'element', tag: 'div', attributes: { class: 'shade-accordion', ...nodeMarks }, children: slot('items', values.exclusive === true ? { accordion: nextId() } : {}) }]
      case 'shade:dialog': {
        const closeLabel = live.closeLabel ? label('closeLabel') : labelNodes(values.closeLabel || (input.locale.startsWith('nl') ? 'Sluiten' : 'Close'), undefined)
        // The heading's level names a tag: only one of the levels the widget declares, whatever a binding gave.
        const level = typeof values.level === 'string' && DIALOG_LEVELS.includes(values.level) ? values.level : '2'
        return [dialogMarkup(nextId(), nodeMarks, label('label'), label('title'), closeLabel, level, slot('content'))]
      }
      case 'shade:tabs':
      case 'shade:menu': {
        const parts: WidgetPart[] = []
        const rest = slot(name === 'shade:tabs' ? 'tabs' : 'items', { collect: parts })
        if (rest.length) report(ctx, node.id, { code: 'widget', reason: `${name} holds only its ${name === 'shade:tabs' ? 'tabs' : 'items'}` })
        const want = name === 'shade:tabs' ? 'shade:tab' : 'shade:menu-item'
        const own = parts.filter(part => part.widget === want)
        if (!own.length) return []
        return name === 'shade:tabs'
          ? [tabsMarkup(nextId(), nodeMarks, typeof values.label === 'string' && values.label ? (spendText(values.label), values.label) : undefined, own)]
          : [menuMarkup(nextId(), nodeMarks, label('label'), own)]
      }
      case 'shade:navigation': {
        // Its name and its button's words are fixed when it renders: a landmark's name, read before the page is.
        if (Object.keys(live).length) report(ctx, node.id, { code: 'widget', reason: 'A navigation\'s properties are fixed when it renders' })
        const dutch = input.locale.startsWith('nl')
        const navLabel = typeof values.label === 'string' && values.label ? values.label : (dutch ? 'Hoofdmenu' : 'Main navigation')
        const toggle = typeof values.toggleLabel === 'string' && values.toggleLabel ? values.toggleLabel : 'Menu'
        spendText(navLabel)
        spendText(toggle)
        return [navigationMarkup(nextId(), nodeMarks, navLabel, [{ kind: 'text', text: toggle }], slot('items'))]
      }
      case 'shade:icon': {
        // The icon set's SVG, written on the server: never in a client island, whose view is rendered in the browser.
        if (ctx.island?.render === 'client') {
          report(ctx, node.id, { code: 'widget', reason: 'An icon can\'t stand in an interactive part' })
          return []
        }
        if (Object.keys(live).length) report(ctx, node.id, { code: 'widget', reason: 'An icon\'s properties are fixed when it renders' })
        const iconName = typeof values.name === 'string' ? values.name : ''
        const svg = iconSvg(iconName, typeof values.label === 'string' && values.label ? values.label : undefined)
        if (!svg) {
          report(ctx, node.id, { code: 'widget', place: 'props.name', reason: `There is no icon "${iconName.slice(0, 64)}"` })
          return []
        }
        spendText(svg)
        return [{ kind: 'icon', name: iconName, svg, attributes: nodeMarks }]
      }
      case 'shade:year': {
        // Written on the server in the site's time zone; the visitor's browser sets its own (`shade-year`). Never in a
        // client island, whose view is rendered in the browser.
        if (ctx.island?.render === 'client') {
          report(ctx, node.id, { code: 'widget', reason: 'A year can\'t stand in an interactive part' })
          return []
        }
        const year = new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: input.timeZone ?? 'UTC' }).format(input.now ?? new Date())
        spendText(year)
        return [yearMarkup(nodeMarks, year)]
      }
      case 'shade:skip-link': {
        // To the page's main content: an id the editor gave it (`main` by default), never a URL.
        const target = typeof values.target === 'string' && values.target ? values.target : 'main'
        if (!/^[A-Za-z][\w-]{0,63}$/.test(target)) {
          report(ctx, node.id, { code: 'widget', place: 'props.target', reason: 'A skip link goes to an id on the page' })
          return []
        }
        const text = live.label ? label('label') : labelNodes(values.label || (input.locale.startsWith('nl') ? 'Naar de inhoud' : 'Skip to content'), undefined)
        return [skipLinkMarkup(nodeMarks, target, text)]
      }
      case 'shade:tab':
      case 'shade:menu-item': {
        if (!ctx.collect) {
          report(ctx, node.id, { code: 'widget', reason: `${name} stands only in ${name === 'shade:tab' ? 'shade:tabs' : 'shade:menu'}` })
          return []
        }
        if (ctx.inLive) {
          report(ctx, node.id, { code: 'widget', reason: `${name} can't stand in a part that repeats or changes in the browser` })
          return []
        }
        const part: WidgetPart = { widget: name, nodeId: node.id, marks: nodeMarks, label: label('label'), content: name === 'shade:tab' ? slot('content') : [] }
        if (name === 'shade:menu-item') {
          const link = LinkLiteral.safeParse(values.link)
          let href: string | null = null
          if (link.success) {
            try {
              const address = link.data.kind === 'url' ? link.data.url : input.links?.(link.data)
              href = address === undefined ? null : runtime.url(address, LINK_SCHEMES)
            } catch {
              href = null
            }
          }
          if (!href) {
            report(ctx, node.id, { code: 'widget', place: 'props.link', reason: 'A menu item needs a link that is allowed' })
            return []
          }
          part.href = href
          part.newTab = link.success && link.data.newTab === true
        }
        ctx.collect.push(part)
        return []
      }
    }
  }

  // Islands and embeds.

  const stateTypeOf = (declaration: NonNullable<IslandNode['state']>[string]): StateType =>
    declaration.type === 'list'
      ? { type: 'list', items: declaration.items ?? 'text' }
      : declaration.type === 'answer' || declaration.type === 'account' ? { type: declaration.type } : { type: declaration.type, ...(declaration.kept ? { kept: true as const } : {}) }

  const resolveIsland = (node: IslandNode, ctx: Ctx): TemplateNode[] => {
    if (ctx.island) {
      report(ctx, node.id, { code: 'island', reason: 'Islands don\'t nest' })
      return []
    }
    const key = [...ctx.path, node.id].join('/')
    const attributes: AttributeValues = { [ISLAND_ATTRIBUTE]: key, ...marks(ctx, node.id) }
    if (node.render === 'server') {
      if (node.state && Object.keys(node.state).length) report(ctx, node.id, { code: 'state', reason: 'A server island holds no state' })
      const deferred = serverIslands === 'defer'
      const island: IslandContext = { render: 'server', frame: ctx.frame, deferred, states: {}, visitorFields: new Set(), translations: new Set() }
      const inner: Ctx = deferred
        ? { ...ctx, island, live: new Set([...ctx.live, 'visitor']) }
        : { ...ctx, island, values: { ...ctx.values, visitor: visitorValue(input.edit ? null : input.visitor) } }
      const template = resolveNodes(node.children, inner)
      if (!deferred) {
        // Rendered for a user: the page is theirs, never for a shared cache.
        if (!input.edit && input.visitor) personal = true
        return [{ kind: 'server-island', key, attributes, children: template as ResolvedNode[] }]
      }
      payloads.set(key, {
        key,
        template,
        visitorFields: [...island.visitorFields].sort(),
        locale: input.locale,
        ...(input.timeZone ? { timeZone: input.timeZone } : {}),
        ...islandTranslations(island)
      })
      return [{ kind: 'server-island', key, attributes, children: null }]
    }

    const states: Record<string, StateType> = {}
    const state: Record<string, PlainValue> = {}
    for (const [name, declaration] of Object.entries(node.state ?? {})) {
      const type = stateTypeOf(declaration)
      const initial = resolveValue(declaration.initial, ctx, node.id, `state.${name}`)
      if (initial.kind !== 'static' || !fitsStateType(type, initial.value)) {
        if (initial.kind !== 'failed') report(ctx, node.id, { code: 'state', place: `state.${name}`, reason: `The first value of ${name} is not ${type.type === 'list' ? `a list of ${type.items}` : type.type === 'answer' ? 'nothing' : type.type}` })
        return []
      }
      states[name] = type
      state[name] = initial.value as PlainValue
      spendValue(initial.value)
    }
    const island: IslandContext = { render: 'client', frame: ctx.frame, deferred: false, states, visitorFields: new Set(), translations: new Set() }
    const inner: Ctx = { ...ctx, island, live: new Set([...ctx.live, 'state']) }
    const template = resolveNodes(node.children, inner)
    const data: ClientIslandData = {
      key,
      state,
      types: states,
      template,
      locale: input.locale,
      ...(input.timeZone ? { timeZone: input.timeZone } : {}),
      ...islandTranslations(island)
    }
    islands.push(data)
    return [{ kind: 'client-island', key, attributes, island: data }]
  }

  const islandTranslations = (island: IslandContext): { translations?: Record<string, string> } => {
    const all = input.translations ?? {}
    if (island.translations === 'all') return { translations: { ...all } }
    const picked: Record<string, string> = {}
    for (const key of island.translations) if (Object.hasOwn(all, key)) picked[key] = all[key]!
    return Object.keys(picked).length ? { translations: picked } : {}
  }

  const resolveEmbed = (node: TreeNode & { type: 'embed' }, ctx: Ctx): TemplateNode[] => {
    const problem = embedProblem(node.html)
    if (problem) {
      report(ctx, node.id, { code: 'embed', reason: problem })
      return []
    }
    const { nodes, removed } = sanitizeEmbed(node.html, { place: ctx.place })
    // What the sanitiser took out, for the editor: tag, attribute and scheme names only.
    if (removed.length) report(ctx, node.id, { code: 'embed', reason: `Removed from the embed: ${removed.slice(0, 10).map(entry => entry.slice(0, 40)).join(', ')}${removed.length > 10 ? '…' : ''}` })
    const mark = marks(ctx, node.id)
    const count = (list: readonly ResolvedNode[]): void => {
      for (const child of list) {
        spend()
        if (child.kind === 'text') spendText(child.text)
        if (child.kind === 'element') {
          for (const value of Object.values(child.attributes)) if (typeof value === 'string') spendText(value)
          if (typeof child.attributes.class === 'string') for (const name of child.attributes.class.split(' ')) classes.add(name)
          count(child.children)
        }
      }
    }
    count(nodes)
    return nodes.map(child => child.kind === 'element' && input.edit ? { ...child, attributes: { ...child.attributes, ...mark } } : child)
  }

  const top: Ctx = {
    frame: { treeId: input.treeId ?? 'page', instance: [], chain: input.component ? [input.component.name] : [] },
    values: {
      ...(input.entry !== undefined ? { entry: input.entry } : {}),
      ...(input.site !== undefined ? { site: input.site } : {}),
      // The page's own language is the locale it is rendered in, whatever the frontend passes.
      page: { ...(input.page ?? {}), language: input.locale },
      ...(input.component ? { props: input.component.props } : {})
    },
    live: EMPTY_SET,
    liveProps: EMPTY_SET,
    island: null,
    inLive: false,
    path: [],
    place: TOP
  }
  // A component previewed alone: its slots have no instance's content, so they show their fallbacks.
  if (input.component) top.frame = { ...top.frame, slots: { content: {}, outer: top } }
  try {
    const nodes = resolveNodes(stored.nodes, top)
    // Each client island's first view, as the renderers will show it: what fails there is the page's issue too (on
    // the server, the islands' runtime reports nothing itself). The first views are part of the page: together they
    // spend what the page left of its budget, so past it the page is refused like any other too large.
    const shared: RenderBudget = { nodes: budget, text: textBudget }
    for (const island of islands) {
      createIsland(island, {
        budget: shared,
        onError: error => issues.push({ code: 'expression', island: island.key, place: error.place, error: error.code, ...(error.path ? { path: error.path } : {}) })
      }).view()
    }
    // Outside islands nothing is live, so the template is plain resolved nodes.
    return done(nodes as ResolvedNode[])
  } catch (error) {
    if (!(error instanceof RenderLimitError)) throw error
    issues.push({ code: 'too-large', reason: error.message })
    islands.length = 0
    payloads.clear()
    personal = false
    return done([])
  }
}

/**
 * What a server island's bindings read as `visitor`: the projection with `signedIn: true`, or `{ signedIn: false }` for
 * nobody, so a page can tell the two apart (`visitor.signedIn`) while the visitor's other fields read as nothing.
 */
export function visitorValue(projection: Record<string, PlainValue> | null | undefined): Record<string, PlainValue> {
  return projection ? { ...projection, signedIn: true } : { signedIn: false }
}

/** What `renderServerIsland` needs at the island's request. */
export interface ServerIslandInput {
  /** The visitor's allow-listed projection (only the fields the payload names are read), or null for nobody. */
  visitor: Record<string, PlainValue> | null
  defaultLocale?: string
  media?: MediaResolver
}

/**
 * A deferred server island's content for this request's visitor (decision 0017): its payload's template evaluated with
 * the visitor. Issues are reported as `resolvePage`'s are. Past the render limits: no nodes and a `too-large` issue.
 */
export function renderServerIsland(payload: ServerIslandPayload, input: ServerIslandInput): { nodes: ResolvedNode[], issues: RenderIssue[] } {
  const issues: RenderIssue[] = []
  let runtime: Runtime
  try {
    runtime = createRuntime({ locale: payload.locale, ...(payload.timeZone ? { timeZone: payload.timeZone } : {}), ...(payload.translations ? { translations: payload.translations } : {}) })
  } catch {
    return { nodes: [], issues: [{ code: 'structure', reason: 'The locale or time zone is not one this runtime knows' }] }
  }
  // Only the fields the island reads, whatever the caller's projection holds.
  const visitor = visitorValue(input.visitor && !payload.visitorFields.includes('*')
    ? Object.fromEntries(payload.visitorFields.filter(field => Object.hasOwn(input.visitor!, field)).map(field => [field, input.visitor![field]!]))
    : input.visitor)
  try {
    const nodes = evaluateTemplate(payload.template, { visitor }, {
      runtime,
      locale: payload.locale,
      ...(input.defaultLocale ? { defaultLocale: input.defaultLocale } : {}),
      ...(input.media ? { media: input.media } : {}),
      onIssue: (issue: TemplateIssue) => issues.push({ code: 'expression', place: issue.place, error: issue.code, ...(issue.path ? { path: issue.path } : {}) })
    })
    return { nodes, issues }
  } catch (error) {
    if (!(error instanceof RenderLimitError)) throw error
    return { nodes: [], issues: [{ code: 'too-large', reason: error.message }] }
  }
}

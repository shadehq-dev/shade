import { createRuntime, evaluate, type PlainValue, type Runtime } from '@shadestack/expressions'
import { embedProblem, SourceLiteral, textIn, TOP, type ComponentDefinition, type ComponentInterface, type Place, type TreeNode, type Value } from '@shadestack/tree'
import type { LinkResolver, MediaResolver } from './attributes.ts'
import { createIsland } from './island.ts'
import { RENDER_LIMITS, RenderLimitError, type RenderBudget } from './limits.ts'
import { resolveComponent } from './resolve-component.ts'
import { resolveElement } from './resolve-element.ts'
import { resolveIsland } from './resolve-island.ts'
import type { ClientIslandData, ResolvedNode, ServerIslandPayload, TemplateNode } from './resolved.ts'
import type { RenderWords } from './widgets.ts'
import { createResolver, EMPTY_SET, readStored, visitorValue, type Ctx, type Resolver } from './resolver.ts'
import { isRichText, richTextNodes, type RichTextMode } from './richtext.ts'
import { sanitizeEmbed } from './sanitize.ts'
import { evaluateTemplate, type TemplateIssue } from './template.ts'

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

/**
 * A component of a library, as the caller gives it: of its definition (`@shadestack/tree`'s `ComponentDefinition`, any
 * schema version of its tree: it is migrated) the tree, defaults (the property's empty value without one), variants and
 * default variant; with its interface, as `describeComponent` and its properties make it.
 */
export interface LibraryComponent extends Pick<ComponentDefinition, 'tree'>, Partial<Pick<ComponentDefinition, 'defaults' | 'variants' | 'defaultVariant'>> {
  interface: ComponentInterface
  /** The id its tree's local styles are keyed by (decision 0015). Default `component:<name>`. */
  treeId?: string
}

export type { LinkResolver } from './attributes.ts'

/** What an embed needs of a consent category: its key, label, hosts and the provider's privacy statement. */
export interface EmbedConsentCategory {
  key: string
  label: string
  hosts: readonly string[]
  privacyUrl?: string | null
}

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
   * The consent categories of the plugins that are on (the site data's `consent`, decision 0018 point 6): an embed
   * (`shade:embed`) names one, and loads only from its hosts, behind its notice. Without them no embed renders.
   */
  consent?: readonly EmbedConsentCategory[]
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
  /**
   * The words SHADE's widgets say when the editor gave none (a dialog's close button, the skip link, an embed's notice):
   * the site data's `words`, in this language (batch ES2b). Without them those widgets render nothing, with an issue.
   */
  words?: RenderWords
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

export type RenderIssueCode
  = | 'structure' | 'tag' | 'attribute' | 'expression' | 'component' | 'recursion' | 'property' | 'slot' | 'island'
    | 'state' | 'event' | 'embed' | 'widget' | 'too-large' | 'too-deep' | 'data'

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

/**
 * Resolves a page (see the top of this file). Never throws for a tree or data: what can't be rendered is left out
 * and reported. A render past the limits (limits.ts) gives no nodes and a `too-large` or `too-deep` issue.
 */
export function resolvePage(input: RenderInput): RenderResult {
  const issues: RenderIssue[] = []
  const none = (): RenderResult => ({ nodes: [], islands: [], classes: [], localStyles: [], interactions: [], personal: false, issues })

  let runtime: Runtime
  try {
    runtime = createRuntime({ locale: input.locale, ...(input.timeZone ? { timeZone: input.timeZone } : {}), ...(input.translations ? { translations: input.translations } : {}) })
  } catch {
    issues.push({ code: 'structure', reason: 'The locale or time zone is not one this runtime knows' })
    return none()
  }
  const stored = readStored(input.tree)
  if (!stored.ok) {
    issues.push({ code: 'structure', reason: stored.reason })
    return none()
  }

  const r = createResolver(input, runtime, issues, resolveNode)
  const done = (nodes: ResolvedNode[]): RenderResult => {
    const result: RenderResult = { nodes, islands: r.islands, classes: [...r.classes].sort(), localStyles: [...r.localStyles].sort(), interactions: [...r.interactions].sort(), personal: r.state.personal, issues }
    if (r.payloads.size) PAYLOADS.set(result, r.payloads)
    return result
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
    const nodes = r.resolveNodes(stored.nodes, top)
    // Each client island's first view, as the renderers will show it: what fails there is the page's issue too (on
    // the server, the islands' runtime reports nothing itself). The first views are part of the page: together they
    // spend what the page left of its budget, so past it the page is refused like any other too large.
    const shared: RenderBudget = { nodes: r.state.budget, text: r.state.textBudget }
    for (const island of r.islands) {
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
    r.islands.length = 0
    r.payloads.clear()
    r.state.personal = false
    return done([])
  }
}

export function resolveNode(r: Resolver, node: TreeNode, ctx: Ctx): TemplateNode[] {
  const { report, spend, resolveNodes } = r
  spend()
  switch (node.type) {
    case 'text': return resolveText(r, node.value, ctx, node.id)
    case 'element': return resolveElement(r, node, ctx)
    case 'if': return resolveIf(r, node, ctx)
    case 'each': return resolveEach(r, node, ctx)
    case 'component': return resolveComponent(r, node, ctx)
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
    case 'island': return resolveIsland(r, node, ctx)
    case 'embed': return resolveEmbed(r, node, ctx)
  }
}

/** How much of a rich text document fits where the output stands (richtext.ts). */
const richAt = (place: Place): { mode: RichTextMode, links: boolean, headings: boolean } => ({
  mode: place.content === 'flow' ? 'block' : place.content === 'phrasing' ? 'inline' : 'text',
  links: !place.noInteractive && !place.forbidden.has('a'),
  headings: !place.forbidden.has('h2')
})

function resolveText(r: Resolver, value: Value<Record<string, string>>, ctx: Ctx, nodeId: string): TemplateNode[] {
  const { input, runtime, report, spend, spendText, marks, resolveValue } = r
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

function resolveIf(r: Resolver, node: TreeNode & { type: 'if' }, ctx: Ctx): TemplateNode[] {
  const { report, resolveValue, resolveNodes } = r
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

function resolveEach(r: Resolver, node: TreeNode & { type: 'each' }, ctx: Ctx): TemplateNode[] {
  const { input, runtime, report, failed, resolveValue, liveValue, resolveNodes } = r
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
    items = value as unknown[]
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
  items.forEach((item: unknown, index: number) => {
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

function resolveEmbed(r: Resolver, node: TreeNode & { type: 'embed' }, ctx: Ctx): TemplateNode[] {
  const { input, classes, report, spend, spendText, marks } = r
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

export { INTERACTION_ATTRIBUTE, visitorValue } from './resolver.ts'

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

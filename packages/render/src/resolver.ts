import { evaluate, ExpressionError, expressionParts, isRecord, type Expression, type PlainValue, type Runtime } from '@shadestack/expressions'
import { isBinding, migrateTree, NodeTree, type JsonValue, type Place, type TreeNode, type Value } from '@shadestack/tree'
import type { AttributeContext } from './attributes.ts'
import { limitError, RENDER_LIMITS, RenderLimitError } from './limits.ts'
import type { RenderInput, RenderIssue } from './resolve.ts'
import type { AttributeValues, ClientIslandData, LiveValue, ServerIslandPayload, StateType, TemplateNode, TemplateValue } from './resolved.ts'
import type { WidgetPart } from './widgets.ts'

// The context of one place in the tree.

/** The tree being resolved: the page's, or a component instance's. */
export interface Frame {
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

export interface IslandContext {
  render: 'server' | 'client'
  /** The tree the island stands in: only its elements answer events. */
  frame: Frame
  deferred: boolean
  states: Readonly<Record<string, StateType>>
  visitorFields: Set<string>
  /** The translation keys its live expressions name, or 'all' when one computes a key. */
  translations: Set<string> | 'all'
}

export interface Ctx {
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

/**
 * The attribute the interactions' runtime finds the elements it animates by (`@shadestack/interactions`'
 * `INTERACTION_ATTRIBUTE`, decision 0015), written as `<tree id>:<node id>` like a local style's key.
 */
export const INTERACTION_ATTRIBUTE = 'data-shade-interaction'

/** The state of one `resolvePage`: what it has left to spend and hand out. */
export interface ResolverState {
  /** The nodes left to resolve (limits.ts). */
  budget: number
  /** The characters of text left. */
  textBudget: number
  /** The component instances' scope captures handed out. */
  captures: number
  /** The widgets' ids handed out. */
  ids: number
  /** Whether a server island was rendered for a user. */
  personal: boolean
}

type Resolved = { kind: 'static', value: unknown } | { kind: 'live', value: LiveValue } | { kind: 'failed' }

/** A stored tree, read: its nodes, or why it can't be. */
export type StoredTree = { ok: true, nodes: TreeNode[] } | { ok: false, reason: string }

/**
 * The resolver context (decision 0017): everything one `resolvePage` shares, passed to the functions that resolve
 * the kinds of node (elements, events, widgets, islands, components): its input, what it collects, its budgets and the
 * helpers that read and spend them.
 */
export interface Resolver {
  input: RenderInput
  runtime: Runtime
  attributeContext: AttributeContext
  issues: RenderIssue[]
  classes: Set<string>
  localStyles: Set<string>
  interactions: Set<string>
  islands: ClientIslandData[]
  payloads: Map<string, ServerIslandPayload>
  /** Library components' stored trees, read once each. */
  components: Map<string, StoredTree>
  serverIslands: 'render' | 'defer'
  state: ResolverState
  where: (ctx: Ctx, nodeId: string | undefined) => Pick<RenderIssue, 'nodeId' | 'instance'>
  report: (ctx: Ctx, nodeId: string | undefined, issue: Omit<RenderIssue, 'nodeId' | 'instance'>) => void
  failed: (ctx: Ctx, nodeId: string, place: string, error: unknown) => void
  spend: () => void
  spendText: (text: string) => void
  spendValue: (value: unknown) => void
  liveValue: (expression: Expression, ctx: Ctx) => LiveValue
  resolveValue: (value: Value<unknown>, ctx: Ctx, nodeId: string, place: string) => Resolved
  templateValue: (expression: Expression, ctx: Ctx, nodeId: string, place: string) => TemplateValue | null
  marks: (ctx: Ctx, nodeId: string) => AttributeValues
  nextId: () => string
  passesOnUnset: (value: Value<JsonValue>, ctx: Ctx) => boolean
  resolveNodes: (nodes: readonly TreeNode[], ctx: Ctx) => TemplateNode[]
}

export const EMPTY_SET: ReadonlySet<string> = new Set()

/** Reads a stored tree: migrated to the current version and checked against the tree's strict shapes. */
export function readStored(input: unknown): StoredTree {
  const migrated = migrateTree(input)
  if (!migrated.ok) return { ok: false, reason: migrated.issues[0]?.message ?? 'The tree cannot be read' }
  const parsed = NodeTree.safeParse(migrated.tree)
  if (!parsed.success) return { ok: false, reason: 'The tree does not have the shape of a node tree' }
  return { ok: true, nodes: parsed.data.nodes }
}

/**
 * What a server island's bindings read as `visitor`: the projection with `signedIn: true`, or `{ signedIn: false }` for
 * nobody, so a page can tell the two apart (`visitor.signedIn`) while the visitor's other fields read as nothing.
 */
export function visitorValue(projection: Record<string, PlainValue> | null | undefined): Record<string, PlainValue> {
  return projection ? { ...projection, signedIn: true } : { signedIn: false }
}

/** Ids of SHADE's widgets' parts: what `idScope` may hold. */
const ID_SCOPE = /^[A-Za-z0-9][\w.:-]{0,63}$/

/**
 * The context of one `resolvePage`. `resolveNode` resolves one node of any kind (resolve.ts): the kinds' functions
 * reach each other through `resolveNodes`, not by importing one another.
 */
export function createResolver(
  input: RenderInput,
  runtime: Runtime,
  issues: RenderIssue[],
  resolveNode: (r: Resolver, node: TreeNode, ctx: Ctx) => TemplateNode[]
): Resolver {
  const classes = new Set<string>()
  const localStyles = new Set<string>()
  const interactions = new Set<string>()
  const islands: ClientIslandData[] = []
  const payloads = new Map<string, ServerIslandPayload>()
  const state: ResolverState = { budget: RENDER_LIMITS.nodes, textBudget: RENDER_LIMITS.text, captures: 0, ids: 0, personal: false }
  const attributeContext: AttributeContext = { runtime, locale: input.locale, defaultLocale: input.defaultLocale, media: input.media, links: input.links }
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
  const report = (ctx: Ctx, nodeId: string | undefined, issue: Omit<RenderIssue, 'nodeId' | 'instance'>): void => void issues.push({ ...where(ctx, nodeId), ...issue })
  const failed = (ctx: Ctx, nodeId: string, place: string, error: unknown) => {
    if (error instanceof RenderLimitError) throw error
    if (!(error instanceof ExpressionError)) throw error
    report(ctx, nodeId, { code: 'expression', place, error: error.code, ...(error.path ? { path: error.path } : {}) })
  }
  const spend = () => {
    if (--state.budget < 0) throw limitError(`The page resolves to more than ${RENDER_LIMITS.nodes} nodes`)
  }
  const spendText = (text: string) => {
    state.textBudget -= text.length
    if (state.textBudget < 0) throw limitError(`The page gives more than ${RENDER_LIMITS.text} characters of text`)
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
        state.textBudget -= 1
        if (Array.isArray(next)) stack.push(...(next as unknown[]))
        else if (isRecord(next)) for (const [key, inner] of Object.entries(next)) stack.push(key, inner)
      }
    }
    if (state.textBudget < 0) throw limitError(`The page gives more than ${RENDER_LIMITS.text} characters of text`)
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
  const nextId = () => `shade:${idScope}:${++state.ids}`

  /** Whether `value` gives on, as it is, a property the instance around leaves unset (`props.<name>`). */
  const passesOnUnset = (value: Value<JsonValue>, ctx: Ctx): boolean => {
    if (!isBinding(value) || !ctx.unsetProps?.size) return false
    const expression = value.expression as { type?: unknown, root?: unknown, keys?: unknown }
    return expression.type === 'path' && expression.root === 'props' && Array.isArray(expression.keys) && expression.keys.length === 1
      && typeof expression.keys[0] === 'string' && ctx.unsetProps.has(expression.keys[0])
  }

  const resolveNodes = (nodes: readonly TreeNode[], ctx: Ctx): TemplateNode[] => {
    const out: TemplateNode[] = []
    for (const node of nodes) out.push(...resolveNode(resolver, node, ctx))
    return out
  }

  const resolver: Resolver = {
    input, runtime, attributeContext, issues, classes, localStyles, interactions, islands, payloads, components: new Map(), serverIslands, state,
    where, report, failed, spend, spendText, spendValue, liveValue, resolveValue, templateValue, marks, nextId, passesOnUnset, resolveNodes
  }
  return resolver
}

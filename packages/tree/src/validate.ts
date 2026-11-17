import { expressionParts, isRecord } from '@shadestack/expressions'
import type { ComponentInterface, ComponentProperty } from './components.ts'
import { ACCOUNT_FIELDS, FORM_EXTRA_NAMES, LOAD_ACTIONS, MAX_LOAD_INTERACTION_MS, socketParams, type Action, type EventHandler, type EventName, type FormInfo, type InteractionInfo, type RouteMethod } from './events.ts'
import { RESERVED_NAMES, stateType, type Expression, type ExpressionChecker, type ExpressionPlace, type Scope, type ScopeRoot, type ScopeState } from './expression.ts'
import { attributeSpec, bindingType, isDomPropertyName, isEventAttribute, isVoid, tagSpec, type AttributeSpec } from './html.ts'
import { inputProblem, DEFAULT_MAX_DEPTH, DEFAULT_MAX_EXPRESSION_PARTS, DEFAULT_MAX_NODES } from './limits.ts'
import { ClassId, LanguageCode, Name, type NodeId } from './names.ts'
import { placeInside, placementProblem, TOP, type Place, type TreeRules } from './nesting.ts'
import { childLists, NodeTree, SCHEMA_VERSION, type ElementNode, type ListName, type NodeType, type StateDeclaration, type TreeNode } from './nodes.ts'
import { LINK_SCHEMES, MEDIA_SCHEMES, SITE_ONLY, urlProblem } from './urls.ts'
import type { ExpressionType } from '@shadestack/expressions'
import { EntryLink, ImageLiteral, isBinding, LinkLiteral, SourceLiteral, type JsonValue, type Translated, type Value, type ValueType } from './values.ts'

/** What kind of problem an issue is, for the editor to translate and group. Its `message` says it in English. */
export type IssueCode
  = | 'structure' // the shape is wrong (a missing field, a key that isn't allowed, a wrong type)
    | 'version' // the tree is at another schema version: `migrateTree` first
    | 'too-large' | 'too-deep'
    | 'duplicate-id'
    | 'tag' // a tag that isn't allowed
    | 'attribute' // an attribute the tag doesn't take
    | 'event-attribute' // an `on*` attribute: never allowed
    | 'attribute-value' // a value of the wrong kind or out of range, or an id or name that would clobber the DOM
    | 'url' // a URL refused by the scheme allow-list
    | 'language' // text in a language the site doesn't have, or without the default language
    | 'nesting' // a node where the content rules don't allow it
    | 'interactive' // an interactive element inside another
    | 'void' // children in a void element
    | 'slot' | 'island' | 'component' | 'property' | 'state'
    | 'embed' // a raw HTML embed saved without the permission to embed
    | 'lock' // a lock on a field the node doesn't have
    | 'name' // an Each's item or index name that clashes with a name already in scope
    | 'binding-not-allowed' // a binding where only a literal may stand (`target`, `rel`, an id, a data source)
    | 'binding-unchecked' // a binding without an expression checker to check it (deny by default)
    | 'expression' // the expression checker refused it
    | 'event' // an event outside a client island, or on an element that doesn't answer it
    | 'action' // an action naming state, a form, a route or an interaction that isn't there
    | 'password' // a password field outside a form of a client island, with events, or in a form an action other than the account action sends

/** One problem in a tree: where (a dotted path from the tree's root, and the node), what, and in plain English. */
export interface TreeIssue {
  code: IssueCode
  /** `nodes.0.children.2.attributes.href`. */
  path: string
  /** The node it concerns; absent for problems of the whole tree. */
  nodeId?: NodeId | undefined
  message: string
  /** The message's translation key (decision 0004 point 19), for the admin; absent for a message with a value in it. */
  key?: string
}

/** What `validateTree` needs to know of a plugin's visitor route: what it declares it answers, as a type of the expressions. */
export interface VisitorRouteInfo {
  answer?: ExpressionType | undefined
}

export interface ValidateTreeOptions extends TreeRules {
  /**
   * The site's languages (decision 0005). With them, every text must have the default language's and may only have
   * these languages'; without them, a text needs at least one language.
   */
  languages?: { default: LanguageCode, others?: readonly LanguageCode[] }
  /**
   * The expressions' type checker (`createExpressionChecker`). Without it, every binding, Each key and action with an
   * expression is refused (`binding-unchecked`).
   */
  expressions?: ExpressionChecker
  /**
   * A plugin's visitor route (decision 0011), for `callRoute` actions and `answer` states: undefined when the plugin
   * has no such route, otherwise what it declares it answers (`answer`, for bindings into its answer state; none when
   * it declares nothing, and then no state keeps its answer). The API passes the installed plugins' routes with
   * `auth: 'user'` or `'public'`. Without it, every route call is refused (deny by default).
   */
  visitorRoutes?: (plugin: string, method: RouteMethod, route: string) => VisitorRouteInfo | undefined
  /**
   * A plugin's socket for visitors at `path` (decision 0011 point 21), for `listenSocket` and `sendSocket`: undefined
   * when the plugin has none, otherwise the message types the visitor may send on it. Without it, every socket action
   * is refused (deny by default).
   */
  visitorSockets?: (plugin: string, path: string) => { messages: readonly string[] } | undefined
  /**
   * Whether the page has this interaction (B5), for `playInteraction`: false when it hasn't, true or how long it runs
   * (`InteractionInfo`) when it has. A `load` may play `MAX_LOAD_INTERACTION_MS` in all, and only one interaction when
   * this doesn't say how long they run. Without it, every one is refused.
   */
  interactions?: (id: string) => boolean | InteractionInfo
  /**
   * What a form of the form builder takes (decision 0010), for `sendForm`: undefined when there is no such published
   * form. Without it, every `sendForm` is refused.
   */
  forms?: (id: string) => FormInfo | undefined
  /**
   * Whether whoever saves may embed raw HTML (editor plan rule 1: a separate permission). Without it, every `embed`
   * node is refused. The API passes it from the saver's role; core keeps embeds unchanged from the stored version
   * when someone without the permission saves.
   */
  embeds?: boolean
}

export type ValidateTreeResult
  = | { ok: true, tree: NodeTree }
    | { ok: false, issues: TreeIssue[] }

/** Where a list's nodes are in a path: `children`, `then`, `slots.body`. */
const listPath = (list: ListName) => list.startsWith('slot:') ? `slots.${list.slice(5)}` : list

const ID_TOKEN = /^[A-Za-z][\w-]{0,63}$/

/** A refinement's translation key (`params: { key }`, decision 0004 point 19), carried onto its issue. */
function keyOf(issue: { code: string, params?: unknown }): { key?: string } {
  const key = issue.code === 'custom' ? (issue.params as { key?: unknown } | undefined)?.key : undefined
  return typeof key === 'string' ? { key } : {}
}

/**
 * Checks untrusted input (from the editor, the API or the AI) as a node tree of the current version. Collects every
 * issue instead of stopping at the first; this is the gate before a tree is stored, and the API runs it on every save.
 *
 * Checks, in order:
 * 1. **Size**: the raw input, before any parsing, and no `__proto__` keys (`limits.ts`). The walk below recurses, at
 *    most as deep as these limits allow.
 * 2. **Version**: the current `SCHEMA_VERSION`; an older tree goes through `migrateTree` first (`readTree` does both).
 * 3. **Structure**: the strict schema of `nodes.ts` (names never `constructor` and the like, an embed's first check).
 *    On failure those issues are returned alone.
 * 4. **Per node**, walking every list:
 *    - unique ids, the node count and depth;
 *    - nesting (`nesting.ts`): allowed tags, content models, required parents, no interactive element inside another,
 *      slots only in a component's tree, no island in an island or where only some tags may stand, a slot's allowed
 *      components and where it stands in its component;
 *    - elements: allowed attributes per tag, never `on*`, values of the right kind, URLs through the scheme allow-list,
 *      ids and names that don't clobber the DOM, no children in void elements;
 *    - text per language against the site's languages;
 *    - component instances against their component (`components`; without it every instance is refused): known
 *      properties of the right type, required ones set, known slots and variants;
 *    - If, Each, islands: an Each's item and index names don't clash with names in scope, a server island holds no
 *      state, state values fit their type;
 *    - embeds only with the permission (`embeds`);
 *    - locks only on fields the node has;
 *    - bindings: only where a binding may stand, each passed to `expressions` with the type expected there, the
 *      scope (`expression.ts`) and, for a URL, its schemes, so a binding can't read `visitor` outside a server island
 *      or `state` outside a client one, nor give a known `javascript:` URL; at most `maxExpressionParts` parts in all;
 *    - events (events.ts): only inside client islands and on elements that answer them (`placementProblem`), each
 *      event once, actions on the island's declared state (a toggle on on/off state, a value of exactly the state's
 *      type), a `navigate` target that is never nothing, forms the island holds (a `sendForm`'s controls named for
 *      its form's fields, `forms`), a `searchSite` into a list of results, visitor routes (`visitorRoutes`) and
 *      interactions (`interactions`) that exist; on `load`, which no visitor starts, only `LOAD_ACTIONS`, and
 *      interactions of `MAX_LOAD_INTERACTION_MS` in all (one, when `interactions` doesn't say how long they run).
 *
 * Issue messages name what is wrong in plain English, because editors and the AI both read them.
 */
export function validateTree(input: unknown, options: ValidateTreeOptions = {}): ValidateTreeResult {
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH
  const maxParts = options.maxExpressionParts ?? DEFAULT_MAX_EXPRESSION_PARTS

  // 1. Size.
  const raw = inputProblem(input, options)
  if (raw) return { ok: false, issues: [{ ...raw, path: '' }] }

  // 2. Version.
  const version = input && typeof input === 'object' ? (input as { version?: unknown }).version : undefined
  if (typeof version === 'number' && version !== SCHEMA_VERSION) {
    const message = version > SCHEMA_VERSION
      ? `This tree was written by a newer SHADE (version ${version}; this one reads up to ${SCHEMA_VERSION})`
      : `This tree is at version ${version}: migrate it to version ${SCHEMA_VERSION} first (migrateTree)`
    return { ok: false, issues: [{ code: 'version', path: 'version', message }] }
  }

  // 3. Structure.
  const parsed = NodeTree.safeParse(input)
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map(issue => ({ code: 'structure', path: issue.path.map(String).join('.'), message: issue.message, ...keyOf(issue) })) }
  }

  // 4. Per node.
  const issues: TreeIssue[] = []
  const seenIds = new Map<string, string>()
  const slotNames = new Map<string, string>()
  let count = 0
  const kind = options.kind ?? 'page'
  const languages = options.languages ? new Set([options.languages.default, ...options.languages.others ?? []]) : null

  const report = (code: IssueCode, path: string, nodeId: string | undefined, message: string, key?: string) => issues.push({ code, path, nodeId, message, ...(key ? { key } : {}) })

  const checkText = (text: Translated, path: string, nodeId: string) => {
    if (!languages || !options.languages) return
    for (const code of Object.keys(text)) {
      if (!languages.has(code)) report('language', `${path}.${code}`, nodeId, `The site has no language "${code}"`)
    }
    if (!Object.hasOwn(text, options.languages.default)) report('language', path, nodeId, `Text in the default language (${options.languages.default}) is required`)
  }

  /** Expression parts checked so far, against `maxParts`. */
  let parts = 0
  let overBudget = false

  const checkExpression = (expression: Expression, expected: ValueType, scope: Scope, path: string, nodeId: string, place: Omit<ExpressionPlace, 'expected' | 'scope'> = {}) => {
    if (!options.expressions) {
      report('binding-unchecked', path, nodeId, 'Bindings cannot be saved without the expression checker')
      return
    }
    // The budget: past it, the tree is refused once and no more expressions are checked.
    parts += expressionParts(expression).length
    if (parts > maxParts) {
      if (!overBudget) report('too-large', path, nodeId, `A tree's expressions may have at most ${maxParts} parts together`)
      overBudget = true
      return
    }
    const problems = options.expressions(expression, { expected, scope, ...place })
    if (!problems) return
    for (const problem of typeof problems === 'string' ? [{ message: problems }] : 'message' in problems ? [problems] : problems) {
      report('expression', problem.at ? `${path}.${problem.at}` : path, nodeId, problem.message)
    }
  }

  /** A literal or a binding, for a place expecting `expected`; `literal` checks a literal's value. */
  const checkValue = <T>(value: Value<T>, expected: ValueType, scope: Scope, path: string, nodeId: string, literal: (value: T) => void) => {
    if (isBinding(value)) checkExpression(value.expression, expected, scope, `${path}.expression`, nodeId)
    else literal(value.value)
  }

  const checkAttribute = (tag: string, name: string, value: Value<unknown>, scope: Scope, path: string, nodeId: string) => {
    if (isEventAttribute(name)) {
      report('event-attribute', path, nodeId, `${name}: event handler attributes are never allowed; interactions and island actions are data`)
      return
    }
    const spec = attributeSpec(tag, name)
    if (!spec) {
      report('attribute', path, nodeId, `<${tag}> does not take the attribute ${name}`)
      return
    }
    if (isBinding(value)) {
      const expected = bindingType(spec)
      if (!expected) report('binding-not-allowed', path, nodeId, `${name} cannot be bound; choose its value`)
      else checkExpression(value.expression, expected, scope, `${path}.expression`, nodeId, spec.kind === 'url' ? { schemes: spec.schemes } : spec.kind === 'media' ? { schemes: MEDIA_SCHEMES } : {})
      return
    }
    const problem = attributeProblem(spec, value.value)
    const isUrl = (spec.kind === 'url' || spec.kind === 'image' || spec.kind === 'media') && typeof value.value === 'string'
    if (problem) report(isUrl ? 'url' : 'attribute-value', `${path}.value`, nodeId, `${name}: ${problem}`)
    else if (spec.kind === 'text') checkText(value.value as Translated, `${path}.value`, nodeId)
  }

  const checkProperty = (property: ComponentProperty, name: string, value: Value<JsonValue>, scope: Scope, path: string, nodeId: string) => {
    const expected = PROPERTY_TYPES[property.type]
    if (isBinding(value)) {
      if (!expected) report('binding-not-allowed', path, nodeId, `The property ${name} cannot be bound; choose its value`)
      else checkExpression(value.expression, expected, scope, `${path}.expression`, nodeId)
      return
    }
    const problem = propertyProblem(property, value.value)
    if (problem) report(property.type === 'link' ? 'url' : 'property', `${path}.value`, nodeId, `The property ${name}: ${problem}`)
    else if ((property.type === 'text' || property.type === 'richtext') && property.translatable !== false) checkText(value.value as Translated, `${path}.value`, nodeId)
  }

  const checkComponent = (node: TreeNode & { type: 'component' }, found: ComponentInterface, scope: Scope, path: string) => {
    if (node.variant !== undefined && !found.variants?.includes(node.variant)) {
      report('component', `${path}.variant`, node.id, `Component "${node.component}" has no variant "${node.variant}"`)
    }
    const props = node.props ?? {}
    for (const [name, value] of Object.entries(props)) {
      const property = Object.hasOwn(found.props, name) ? found.props[name] : undefined
      if (!property) report('property', `${path}.props.${name}`, node.id, `Component "${node.component}" has no property ${name}`)
      else checkProperty(property, name, value, scope, `${path}.props.${name}`, node.id)
    }
    for (const [name, property] of Object.entries(found.props)) {
      if (property.required && !Object.hasOwn(props, name)) report('property', `${path}.props`, node.id, `Component "${node.component}" needs the property ${name}`)
    }
    for (const name of Object.keys(node.slots ?? {})) {
      if (!Object.hasOwn(found.slots, name)) report('slot', `${path}.slots.${name}`, node.id, `Component "${node.component}" has no slot ${name}`)
    }
  }

  const checkState = (name: string, declaration: StateDeclaration, scope: Scope, path: string, nodeId: string) => {
    if (declaration.type === 'account') {
      // Who is signed in starts as nothing: only the account action fills it.
      if (declaration.initial.kind !== 'literal' || declaration.initial.value !== null) report('state', `${path}.initial`, nodeId, `The state ${name} keeps who is signed in; it starts as nothing`)
      return
    }
    if (declaration.type === 'socket') {
      // What a socket heard starts as nothing: only `listenSocket` fills it (the page shows it closed until then).
      if (declaration.initial.kind !== 'literal' || declaration.initial.value !== null) report('state', `${path}.initial`, nodeId, `The state ${name} keeps what a socket heard; it starts as nothing`)
      return
    }
    if (declaration.type === 'answer') {
      // A route's answer starts as nothing: only its route call fills it.
      if (declaration.initial.kind !== 'literal' || declaration.initial.value !== null) report('state', `${path}.initial`, nodeId, `The state ${name} keeps a route's answer; it starts as nothing`)
      const route = declaration.route!
      if (!options.visitorRoutes) report('state', `${path}.route`, nodeId, 'Route answers cannot be checked: no plugin routes were given')
      else {
        const info = options.visitorRoutes(route.plugin, route.method, route.route)
        if (!info) report('state', `${path}.route`, nodeId, `The plugin ${route.plugin} has no visitor route ${route.method} ${route.route}`)
        else if (!info.answer) report('state', `${path}.route`, nodeId, `The route ${route.method} ${route.route} of ${route.plugin} doesn't say what it answers, so its answer can't be kept`)
      }
      return
    }
    checkValue(declaration.initial, STATE_TYPES[declaration.type], scope, `${path}.initial`, nodeId, (initial) => {
      const items = declaration.items ?? 'text'
      // Results start empty: `searchSite` fills them.
      const fits = declaration.type === 'list'
        ? Array.isArray(initial) && (items === 'searchResult' ? initial.length === 0 : initial.every(item => typeof item === (items === 'text' ? 'string' : items)))
        : typeof initial === (declaration.type === 'text' ? 'string' : declaration.type)
      if (!fits) report('state', `${path}.initial.value`, nodeId, declaration.type === 'list' && items === 'searchResult' ? `The state ${name} holds search results; it starts empty` : declaration.type === 'list' ? `The state ${name} is a list of ${items}; its first value must be one too` : `The state ${name} is a ${declaration.type}; its first value must be one too`)
    })
  }

  /**
   * One action of an event `on`, inside the client island `island` (placement is `placementProblem`'s). Its
   * expressions may read `event`, the element it runs for, besides the island's scope.
   */
  const checkAction = (action: Action, on: EventName, island: IslandContext, outer: Scope, path: string, nodeId: string) => {
    const scope: Scope = { ...outer, roots: [...outer.roots, 'event'] }
    const state = (name: string) => scope.state.find(declared => declared.name === name)
    // `load` runs without the visitor doing anything: it may change the island, never leave the page, send a form
    // or change something on the server in the visitor's name.
    const loadName = action.action === 'callRoute' ? `callRoute ${action.method}` : action.action === 'account' ? `account ${action.step}` : action.action
    if (on === 'load' && !LOAD_ACTIONS.has(loadName)) {
      const what = action.action === 'callRoute' ? `a ${action.method} route call` : action.action === 'account' ? `the account step ${action.step}` : action.action
      report('action', path, nodeId, `${what} can't run on load: no visitor started it (on load: set or toggle state, play an interaction, GET a route, or read the account)`)
    }
    switch (action.action) {
      case 'setState': {
        const declared = state(action.state)
        if (!declared) report('action', `${path}.state`, nodeId, `The island has no state ${action.state}`)
        else if (declared.type === 'answer') report('action', `${path}.state`, nodeId, `${action.state} keeps a route's answer: only calling the route changes it`)
        else if (declared.type === 'account') report('action', `${path}.state`, nodeId, `${action.state} keeps who is signed in: only the account action changes it`)
        else if (declared.type === 'socket') report('action', `${path}.state`, nodeId, `${action.state} keeps what a socket heard: only listening to the socket changes it`)
        else checkExpression(action.value, STATE_TYPES[declared.type], scope, `${path}.value`, nodeId, { type: stateType(declared) })
        break
      }
      case 'toggleState': {
        const declared = state(action.state)
        if (!declared) report('action', `${path}.state`, nodeId, `The island has no state ${action.state}`)
        else if (declared.type !== 'boolean') report('action', `${path}.state`, nodeId, `Only on/off state is toggled; ${action.state} is a ${declared.type} (set it instead)`)
        break
      }
      case 'navigate':
        if (isBinding(action.to)) checkExpression(action.to.expression, 'url', scope, `${path}.to.expression`, nodeId, { required: true, schemes: LINK_SCHEMES })
        break
      case 'submitForm':
        if (!island.forms.has(action.form)) report('action', `${path}.form`, nodeId, `The island has no form with the id ${action.form}`)
        break
      case 'copyText': {
        checkExpression(action.text, 'text', scope, `${path}.text`, nodeId)
        if (action.status !== undefined) {
          const declared = state(action.status)
          if (!declared) report('action', `${path}.status`, nodeId, `The island has no state ${action.status}`)
          else if (declared.type !== 'text') report('action', `${path}.status`, nodeId, `Whether it was copied is text; ${action.status} is a ${declared.type}`)
        }
        break
      }
      case 'sendForm': {
        const declared = state(action.status)
        if (!declared) report('action', `${path}.status`, nodeId, `The island has no state ${action.status}`)
        else if (declared.type !== 'text') report('action', `${path}.status`, nodeId, `A form's outcome is text; ${action.status} is a ${declared.type}`)
        const form = action.form === undefined ? island.form : island.forms.get(action.form)
        if (!form) {
          report('action', action.form === undefined ? path : `${path}.form`, nodeId, action.form === undefined ? 'Sending a form needs the form: put it on the form or inside it, or name the form' : `The island has no form with the id ${action.form}`)
        } else if (holdsPassword(form)) report('password', path, nodeId, 'A form with a password field goes only to the account action')
        if (!options.forms) report('action', `${path}.to`, nodeId, 'Forms cannot be checked: no forms were given')
        else {
          const info = options.forms(action.to)
          if (!info) report('action', `${path}.to`, nodeId, 'There is no published form with this id')
          else if (form) for (const problem of formProblems(form, info)) report('action', `${path}.to`, nodeId, problem)
        }
        break
      }
      case 'searchSite': {
        checkExpression(action.query, 'text', scope, `${path}.query`, nodeId)
        const declared = state(action.results)
        if (!declared) report('action', `${path}.results`, nodeId, `The island has no state ${action.results}`)
        else if (declared.type !== 'list' || declared.items !== 'searchResult') report('action', `${path}.results`, nodeId, `Search results go in a list of search results; ${action.results} is not one`)
        break
      }
      case 'callRoute': {
        if (!options.visitorRoutes) report('action', path, nodeId, 'Route calls cannot be checked: no plugin routes were given')
        else if (!options.visitorRoutes(action.plugin, action.method, action.route)) report('action', `${path}.route`, nodeId, `The plugin ${action.plugin} has no visitor route ${action.method} ${action.route}`)
        for (const [name, value] of Object.entries(action.query ?? {})) checkExpression(value, 'data', scope, `${path}.query.${name}`, nodeId)
        for (const [name, value] of Object.entries(action.body ?? {})) checkExpression(value, 'data', scope, `${path}.body.${name}`, nodeId)
        if (action.result !== undefined) {
          const declared = state(action.result)
          const keeps = declared?.type === 'answer' ? declared.route : undefined
          if (!declared) report('action', `${path}.result`, nodeId, `The island has no state ${action.result}`)
          else if (!keeps || keeps.plugin !== action.plugin || keeps.method !== action.method || keeps.route !== action.route) {
            report('action', `${path}.result`, nodeId, `${action.result} doesn't keep the answer of ${action.method} ${action.route} of ${action.plugin}`)
          }
        }
        if (action.status !== undefined) {
          const declared = state(action.status)
          if (!declared) report('action', `${path}.status`, nodeId, `The island has no state ${action.status}`)
          else if (declared.type !== 'text') report('action', `${path}.status`, nodeId, `How a call went is text; ${action.status} is a ${declared.type}`)
        }
        if (action.form === true && !island.form) report('action', `${path}.form`, nodeId, 'Sending a form needs the form: put it on the form or inside it, or name the form')
        else if (typeof action.form === 'string' && !island.forms.has(action.form)) report('action', `${path}.form`, nodeId, `The island has no form with the id ${action.form}`)
        else if (action.form !== undefined && holdsPassword((action.form === true ? island.form : island.forms.get(action.form))!)) report('password', `${path}.form`, nodeId, 'A form with a password field goes only to the account action')
        if (action.form !== undefined && (action.method === 'GET' || action.method === 'DELETE')) report('action', `${path}.form`, nodeId, `A ${action.method} call sends no form: send it with POST, PUT or PATCH`)
        if (action.idempotent && action.method === 'GET') report('action', `${path}.idempotent`, nodeId, 'A GET call changes nothing: it needs no idempotency key')
        if (action.repeat) {
          if (action.method !== 'GET') report('action', `${path}.repeat`, nodeId, `Only a GET call repeats: a ${action.method} call changes something each time`)
          checkExpression(action.repeat.while, 'boolean', scope, `${path}.repeat.while`, nodeId)
        }
        break
      }
      case 'account': {
        const status = state(action.status)
        if (!status) report('action', `${path}.status`, nodeId, `The island has no state ${action.status}`)
        else if (status.type !== 'text') report('action', `${path}.status`, nodeId, `How an account step went is text; ${action.status} is a ${status.type}`)
        if (action.user !== undefined) {
          const user = state(action.user)
          if (!user) report('action', `${path}.user`, nodeId, `The island has no state ${action.user}`)
          else if (user.type !== 'account') report('action', `${path}.user`, nodeId, `Who is signed in goes in an account state; ${action.user} is a ${user.type}`)
        }
        const fields = ACCOUNT_FIELDS[action.step]
        if (!fields) {
          if (action.form !== undefined) report('action', `${path}.form`, nodeId, `The account step ${action.step} sends no form`)
          break
        }
        const form = action.form === undefined ? island.form : island.forms.get(action.form)
        if (!form) report('action', action.form === undefined ? path : `${path}.form`, nodeId, action.form === undefined ? `The account step ${action.step} sends a form: put it on the form or inside it, or name the form` : `The island has no form with the id ${action.form}`)
        else {
          const names = controlNames(form)
          for (const field of fields) if (!names.has(field)) report('action', path, nodeId, `The account step ${action.step} needs a control named ${field} in its form`)
        }
        break
      }
      case 'listenSocket': {
        const declared = state(action.socket)
        if (!declared) report('action', `${path}.socket`, nodeId, `The island has no state ${action.socket}`)
        else if (declared.type !== 'socket') report('action', `${path}.socket`, nodeId, `What a socket heard goes in a socket state; ${action.socket} is a ${declared.type}`)
        if (!options.visitorSockets) report('action', path, nodeId, 'Sockets cannot be checked: no plugin sockets were given')
        else if (!options.visitorSockets(action.plugin, action.path)) report('action', `${path}.path`, nodeId, `The plugin ${action.plugin} has no socket for visitors at ${action.path}`)
        const given = Object.keys(action.params ?? {})
        for (const name of socketParams(action.path)) if (!given.includes(name)) report('action', `${path}.params`, nodeId, `The socket path needs the parameter ${name}`)
        for (const name of given) {
          if (!socketParams(action.path).includes(name)) report('action', `${path}.params.${name}`, nodeId, `The socket path has no parameter ${name}`)
          else checkExpression(action.params![name]!, 'text', scope, `${path}.params.${name}`, nodeId)
        }
        // What runs after each message is checked as on load: it may only read or change the island.
        for (const [index, then] of (action.then ?? []).entries()) {
          if (then.action === 'listenSocket' || then.action === 'sendSocket') report('action', `${path}.then.${index}`, nodeId, 'A socket does not open or send on a socket after a message')
          else checkAction(then, 'load', island, outer, `${path}.then.${index}`, nodeId)
        }
        break
      }
      case 'sendSocket': {
        const declared = state(action.socket)
        if (!declared) report('action', `${path}.socket`, nodeId, `The island has no state ${action.socket}`)
        else if (declared.type !== 'socket') report('action', `${path}.socket`, nodeId, `A message goes on the socket of a socket state; ${action.socket} is a ${declared.type}`)
        const listens = island.sockets.get(action.socket)
        if (!listens) report('action', `${path}.socket`, nodeId, `Nothing in the island listens to a socket into ${action.socket}`)
        else if (options.visitorSockets) {
          const socket = options.visitorSockets(listens.plugin, listens.path)
          if (socket && !socket.messages.includes(action.type)) report('action', `${path}.type`, nodeId, `The socket ${listens.path} of ${listens.plugin} takes no message of the type ${action.type}`)
        }
        for (const [name, value] of Object.entries(action.data ?? {})) checkExpression(value, 'data', scope, `${path}.data.${name}`, nodeId)
        break
      }
      case 'playInteraction':
        if (!options.interactions) report('action', path, nodeId, 'Interactions cannot be checked: no interactions were given')
        else if (!options.interactions(action.interaction)) report('action', `${path}.interaction`, nodeId, `The page has no interaction ${action.interaction}`)
        break
    }
  }

  /**
   * What a `load` plays in all: its interactions run one after the other, without a visitor starting them, so their
   * times add up to at most `MAX_LOAD_INTERACTION_MS`; one interaction only, when how long they run isn't known.
   * Interactions that don't exist are `checkAction`'s.
   */
  const checkLoadPlays = (actions: readonly Action[], path: string, nodeId: string) => {
    const lookup = options.interactions
    if (!lookup) return
    const found = actions.flatMap(action => action.action === 'playInteraction' ? [lookup(action.interaction)] : [])
    if (found.length === 0 || found.some(info => info === false)) return
    if (found.some(info => info === true)) {
      if (found.length > 1) report('action', path, nodeId, 'On load, one interaction plays at most: how long these run is not known, and no visitor started them')
      return
    }
    // A time that isn't one counts as too long.
    const total = found.reduce((sum, info) => {
      const duration = (info as InteractionInfo).duration
      return sum + (Number.isFinite(duration) && duration >= 0 ? duration : Number.POSITIVE_INFINITY)
    }, 0)
    if (total > MAX_LOAD_INTERACTION_MS) {
      report('action', path, nodeId, `On load, the interactions played run at most ${MAX_LOAD_INTERACTION_MS / 1000} seconds in all (WCAG 2.2.2): no visitor started them${Number.isFinite(total) ? `; these run ${total} ms` : ''}`)
    }
  }

  const checkEvents = (handlers: readonly EventHandler[], island: IslandContext | null, scope: Scope, path: string, nodeId: string) => {
    // Outside a client island, `placementProblem` has refused the events already.
    if (!island) return
    handlers.forEach((handler, index) => {
      if (handlers.findIndex(other => other.on === handler.on && other.key === handler.key) !== index) {
        report('event', `${path}.${index}`, nodeId, `The ${handler.on}${handler.key ? ` (${handler.key})` : ''} event is listed twice; put its actions in one list`)
      }
      handler.actions.forEach((action, at) => checkAction(action, handler.on, island, scope, `${path}.${index}.actions.${at}`, nodeId))
      if (handler.on === 'load') checkLoadPlays(handler.actions, `${path}.${index}.actions`, nodeId)
    })
  }

  /** Each locked field must be one the node's type has: `tag`, `attributes.href` for an attribute the tag takes. */
  const checkLocks = (node: TreeNode, path: string) => {
    node.locks?.properties?.forEach((field, index) => {
      const [base = '', key] = field.split('.') as [string, string | undefined]
      const own = LOCKABLE_FIELDS[node.type]
      let known = own.includes(base) && (key === undefined || Object.hasOwn(LOCKABLE_RECORDS, base))
      if (known && key !== undefined) {
        if (node.type === 'element' && base === 'attributes') known = !isEventAttribute(key) && attributeSpec(node.tag, key) !== undefined
        else if (node.type === 'component' && base === 'props') {
          const found = options.components?.(node.component)
          known = found ? Object.hasOwn(found.props, key) : Name.safeParse(key).success
        } else if (node.type === 'island' && base === 'state') known = !!node.state && Object.hasOwn(node.state, key)
      }
      if (!known) report('lock', `${path}.locks.properties.${index}`, node.id, `A ${node.type} node has no field ${field} to lock`)
    })
  }

  /** Names an Each may not take here: the roots and the items and indexes already in scope. */
  const takenNames = (scope: Scope) => new Set<string>([...RESERVED_NAMES, ...scope.items.flatMap(item => item.index ? [item.name, item.index] : [item.name])])

  const visit = (nodes: readonly TreeNode[], place: Place, scope: Scope, island: IslandContext | null, basePath: string): void => {
    nodes.forEach((node, index) => {
      const path = `${basePath}.${index}`
      count++

      const first = seenIds.get(node.id)
      if (first !== undefined) report('duplicate-id', `${path}.id`, node.id, `The id "${node.id}" is used twice (also at ${first})`)
      else seenIds.set(node.id, path)

      if (place.depth > maxDepth) report('too-deep', path, node.id, `Nodes may be nested at most ${maxDepth} levels deep`)

      const problem = placementProblem(place, node, options)
      if (problem) report(problem.code, path, node.id, problem.message, problem.key)
      checkLocks(node, path)

      let inner = scope
      let innerIsland = island
      switch (node.type) {
        case 'element': {
          if (!tagSpec(node.tag)) return
          // A password goes to SHADE's account routes only: in a form of a client island, which only the account action
          // sends, never read by an event of its own (whose formulas could copy it elsewhere).
          if (isPassword(node)) {
            if (!island?.form) report('password', path, node.id, 'A password field stands only in a form of an interactive part, for the account action')
            if (node.events?.length) report('password', `${path}.events`, node.id, 'A password field answers no events: only the account action reads it, from its form')
          }
          for (const [name, value] of Object.entries(node.attributes ?? {})) checkAttribute(node.tag, name, value, scope, `${path}.attributes.${name}`, node.id)
          if (Object.keys(node.attributes ?? {}).length > MAX_ATTRIBUTES) report('attribute', `${path}.attributes`, node.id, `An element may have at most ${MAX_ATTRIBUTES} attributes`)
          // Inside a form of a client island, a `sendForm` sends that form.
          if (island && node.tag === 'form') innerIsland = { ...island, form: node }
          if (node.events) checkEvents(node.events, innerIsland, scope, `${path}.events`, node.id)
          if (isVoid(node.tag) && node.children?.length) {
            report('void', `${path}.children`, node.id, `<${node.tag}> cannot contain anything`)
            return
          }
          break
        }
        case 'text':
          checkValue(node.value, 'content', scope, `${path}.value`, node.id, text => checkText(text, `${path}.value.value`, node.id))
          break
        case 'component': {
          // Without the components there is nothing to check an instance's properties against: refused (deny by default).
          if (!options.components) report('component', path, node.id, `Component "${node.component}" cannot be checked: no components were given`)
          const found = options.components?.(node.component)
          if (found) checkComponent(node, found, scope, path)
          break
        }
        case 'if':
          checkValue(node.condition, 'boolean', scope, `${path}.condition`, node.id, () => {})
          break
        case 'each': {
          // A data source written in the tree has been checked by its schema; a binding must give a list or a source.
          if (isBinding(node.source)) checkExpression(node.source.expression, 'list', scope, `${path}.source.expression`, node.id)
          const taken = takenNames(scope)
          if (taken.has(node.item)) report('name', `${path}.item`, node.id, `The name ${node.item} is already in use here; choose another for the items`)
          if (node.index !== undefined && (taken.has(node.index) || node.index === node.item)) report('name', `${path}.index`, node.id, `The name ${node.index} is already in use here; choose another for the position`)
          // The Each's own scope goes with its item, so the checker types the item once, where the Each stands.
          inner = { ...scope, items: [...scope.items, { name: node.item, index: node.index, nodeId: node.id, from: node.source, scope }] }
          checkExpression(node.key, 'key', inner, `${path}.key`, node.id)
          break
        }
        case 'slot': {
          const firstSlot = slotNames.get(node.name)
          if (firstSlot !== undefined) report('slot', `${path}.name`, node.id, `The slot ${node.name} is placed twice (also at ${firstSlot})`)
          else slotNames.set(node.name, path)
          break
        }
        case 'island': {
          const state = Object.entries(node.state ?? {})
          if (node.render === 'server' && state.length) report('state', `${path}.state`, node.id, 'Only a client island holds state')
          for (const [name, declaration] of state) checkState(name, declaration, scope, `${path}.state.${name}`, node.id)
          // A server island renders per visitor on the server: it may read the visitor. A client island's content
          // reaches the browser as it is: it reads its state, never the visitor.
          const roots: ScopeRoot[] = [...scope.roots, node.render === 'server' ? 'visitor' : 'state']
          const declared: ScopeState[] = node.render === 'client'
            ? state.map(([name, { type, items, route }]) => ({ name, type, items, route, answer: route ? options.visitorRoutes?.(route.plugin, route.method, route.route)?.answer : undefined }))
            : []
          inner = { ...scope, roots, state: declared }
          innerIsland = node.render === 'client' ? { forms: formsIn(node), form: null, sockets: socketsIn(node) } : null
          break
        }
        case 'embed':
          if (!options.embeds) report('embed', path, node.id, 'Raw HTML embeds need the permission to embed')
          break
      }

      for (const [list, children] of childLists(node)) {
        // An Each's `empty` shows when there are no items: its item isn't in scope there.
        const listScope = node.type === 'each' && list === 'empty' ? scope : inner
        visit(children, placeInside(place, node, list, options), listScope, innerIsland, `${path}.${listPath(list)}`)
      }
    })
  }

  const roots: ScopeRoot[] = kind === 'component' ? ['entry', 'site', 'page', 'props'] : ['entry', 'site', 'page']
  visit(parsed.data.nodes, TOP, { roots, items: [], state: [] }, null, 'nodes')

  if (count > maxNodes) issues.unshift({ code: 'too-large', path: '', message: `A tree may hold at most ${maxNodes} nodes, this one has ${count}` })
  return issues.length ? { ok: false, issues } : { ok: true, tree: parsed.data }
}

const MAX_ATTRIBUTES = 64

/** What actions inside a client island may name: the forms it holds, by their literal ids, and the form they stand on or in. */
interface IslandContext {
  forms: ReadonlyMap<string, ElementNode>
  form: ElementNode | null
  /** The sockets its `listenSocket` actions open, by the socket state they fill. */
  sockets: ReadonlyMap<string, { plugin: string, path: string }>
}

/** The forms in `island`'s own tree with a literal id (not inside component instances, whose trees are their own). Iterative. */
function formsIn(island: TreeNode): Map<string, ElementNode> {
  const forms = new Map<string, ElementNode>()
  const stack: TreeNode[] = [island]
  while (stack.length) {
    const node = stack.pop()!
    if (node.type === 'element' && node.tag === 'form') {
      const id = (node as ElementNode).attributes?.id
      if (id?.kind === 'literal' && typeof id.value === 'string') forms.set(id.value, node as ElementNode)
    }
    for (const [, children] of childLists(node)) stack.push(...children)
  }
  return forms
}

/** The sockets `island`'s own tree opens with `listenSocket`, by the state they fill. Iterative. */
function socketsIn(island: TreeNode): Map<string, { plugin: string, path: string }> {
  const sockets = new Map<string, { plugin: string, path: string }>()
  const stack: TreeNode[] = [island]
  while (stack.length) {
    const node = stack.pop()!
    if (node.type === 'element') {
      for (const handler of (node as ElementNode).events ?? []) {
        for (const action of handler.actions) if (action.action === 'listenSocket') sockets.set(action.socket, { plugin: action.plugin, path: action.path })
      }
    }
    for (const [, children] of childLists(node)) stack.push(...children)
  }
  return sockets
}

const CONTROL_TAGS: ReadonlySet<string> = new Set(['input', 'select', 'textarea'])
const BUTTON_TYPES: ReadonlySet<string> = new Set(['submit', 'button', 'reset', 'image'])

/**
 * Why `form` can't be sent to a form that takes `info`: a control whose name isn't one of its fields (or the
 * honeypot and the consent box), a required field or the consent box it lacks. Controls are those in its own tree
 * with a literal name; buttons send nothing. Iterative.
 */
/** Whether an element is a password field. */
const isPassword = (node: ElementNode): boolean => node.tag === 'input' && node.attributes?.type?.kind === 'literal' && node.attributes.type.value === 'password'

/** Whether a form holds a password field, however deep. */
export function holdsPassword(form: ElementNode): boolean {
  const stack: TreeNode[] = [...form.children ?? []]
  while (stack.length) {
    const node = stack.pop()!
    if (node.type === 'element' && isPassword(node)) return true
    for (const [, children] of childLists(node)) stack.push(...children)
  }
  return false
}

/** The names of a form's controls (buttons left out), as it sends them. */
function controlNames(form: ElementNode): Set<string> {
  const names = new Set<string>()
  const stack: TreeNode[] = [...form.children ?? []]
  while (stack.length) {
    const node = stack.pop()!
    if (node.type === 'element' && CONTROL_TAGS.has(node.tag)) {
      const { name, type } = (node as ElementNode).attributes ?? {}
      const button = node.tag === 'input' && type?.kind === 'literal' && BUTTON_TYPES.has(String(type.value))
      if (!button && name?.kind === 'literal' && typeof name.value === 'string') names.add(name.value)
    }
    for (const [, children] of childLists(node)) stack.push(...children)
  }
  return names
}

function formProblems(form: ElementNode, info: FormInfo): string[] {
  const names = new Set<string>()
  const problems: string[] = []
  const fields = new Set([...info.fields.map(field => field.name), ...FORM_EXTRA_NAMES])
  const stack: TreeNode[] = [...form.children ?? []]
  while (stack.length) {
    const node = stack.pop()!
    if (node.type === 'element' && CONTROL_TAGS.has(node.tag)) {
      const { name, type } = (node as ElementNode).attributes ?? {}
      const button = node.tag === 'input' && type?.kind === 'literal' && BUTTON_TYPES.has(String(type.value))
      if (!button && name?.kind === 'literal' && typeof name.value === 'string') {
        names.add(name.value)
        if (!fields.has(name.value)) problems.push(`The form has no field ${name.value}`)
      }
    }
    for (const [, children] of childLists(node)) stack.push(...children)
  }
  for (const field of info.fields) if (field.required && !names.has(field.name)) problems.push(`The form needs its field ${field.name}`)
  if (info.consent && !names.has('consent')) problems.push('The form asks for consent: it needs a consent checkbox named consent')
  return problems
}

const STATE_TYPES = { text: 'text', number: 'number', boolean: 'boolean', list: 'list', answer: 'data', account: 'data', socket: 'data' } as const satisfies Record<StateDeclaration['type'], ValueType>
/** The type a binding must give for a property, or null when the property is literal only. */
const PROPERTY_TYPES: Record<ComponentProperty['type'], ValueType | null> = {
  text: 'text',
  richtext: 'richtext',
  number: 'number',
  toggle: 'boolean',
  choice: 'text',
  link: 'link',
  image: 'image',
  source: null,
  class: null,
  data: null
}

/** The fields a lock may name, per node type (`locks.properties`); see `LOCKABLE_RECORDS` for dotted ones. */
export const LOCKABLE_FIELDS: Record<NodeType, readonly string[]> = {
  element: ['tag', 'attributes', 'events'],
  text: ['value'],
  component: ['component', 'variant', 'props'],
  if: ['condition'],
  each: ['source', 'item', 'index', 'key'],
  slot: ['name'],
  island: ['render', 'state'],
  embed: ['html']
}
/** Fields that are records, whose single entries a lock may name: `attributes.href`, `props.title`, `state.open`. */
const LOCKABLE_RECORDS = { attributes: true, props: true, state: true } as const

function isTranslated(value: unknown, check: (text: unknown) => boolean): boolean {
  return isRecord(value) && Object.keys(value).length > 0 && Object.entries(value).every(([code, text]) => LanguageCode.safeParse(code).success && check(text))
}

const isRichText = (value: unknown) => isRecord(value) && value.type === 'doc' && (value.content === undefined || Array.isArray(value.content))

/** An id or a name: the token pattern, and never a property of the document, a form or the window (`html.ts`). */
function nameProblem(value: unknown, what: 'an id' | 'a name'): string | null {
  if (typeof value !== 'string' || !ID_TOKEN.test(value)) return `takes ${what}: a letter, then letters, digits, - or _`
  if (isDomPropertyName(value)) return `${value} is the name of a property of the page or a form; choose another (such as ${value}-field)`
  return null
}

/** Why `value` is not a valid literal for an attribute of this spec, or null. */
export function attributeProblem(spec: AttributeSpec, value: unknown): string | null {
  switch (spec.kind) {
    case 'text':
      return isTranslated(value, text => typeof text === 'string') ? null : 'takes text per language'
    case 'string':
      return typeof value === 'string' && value.length <= (spec.max ?? 2000) ? null : 'takes a string'
    case 'url':
      if (typeof value === 'string') return urlProblem(value, spec.schemes)
      if (!spec.entries) return 'takes a URL'
      return EntryLink.safeParse(value).success ? null : 'takes a URL or a page'
    case 'image':
      if (typeof value === 'string') return urlProblem(value, SITE_ONLY)
      return ImageLiteral.safeParse(value).success ? null : 'takes an image from the media library or an address on the site'
    case 'media':
      // The file's type is the renderer's to check (and, on save, the check of the json field holding it): the tree doesn't know the library.
      if (typeof value === 'string') return urlProblem(value, MEDIA_SCHEMES)
      return ImageLiteral.safeParse(value).success ? null : 'takes a file from the media library or an address'
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return 'takes a number'
      if (spec.integer && !Number.isInteger(value)) return 'takes a whole number'
      if ((spec.min !== undefined && value < spec.min) || (spec.max !== undefined && value > spec.max)) return `takes a number from ${spec.min ?? '-∞'} to ${spec.max ?? '∞'}`
      return null
    case 'boolean':
      return typeof value === 'boolean' ? null : 'is on or off (true or false)'
    case 'id':
      return nameProblem(value, 'an id')
    case 'name':
      return nameProblem(value, 'a name')
    case 'ids':
      return typeof value === 'string' && value.split(' ').every(id => ID_TOKEN.test(id)) ? null : 'takes ids separated by single spaces'
    case 'enum':
      return typeof value === 'string' && spec.values.includes(value) ? null : `takes one of ${spec.values.join(', ')}`
    case 'tokens': {
      if (typeof value !== 'string') return `takes some of ${spec.values.join(', ')}`
      const tokens = value.split(' ')
      return tokens.every(token => spec.values.includes(token)) && new Set(tokens).size === tokens.length ? null : `takes some of ${spec.values.join(', ')}, separated by single spaces`
    }
    case 'language':
      return LanguageCode.safeParse(value).success ? null : 'takes a language code such as nl, en or nl-BE'
  }
}

/** Why `value` is not a valid literal for a component property, or null. */
export function propertyProblem(property: ComponentProperty, value: JsonValue): string | null {
  const translatable = property.translatable !== false
  switch (property.type) {
    case 'text':
      if (translatable) return isTranslated(value, text => typeof text === 'string' && text.length <= 10_000) ? null : 'takes text per language'
      return typeof value === 'string' && value.length <= 10_000 ? null : 'takes a text'
    case 'richtext':
      if (translatable) return isTranslated(value, isRichText) ? null : 'takes rich text per language'
      return isRichText(value) ? null : 'takes rich text'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : 'takes a number'
    case 'toggle':
      return typeof value === 'boolean' ? null : 'is on or off (true or false)'
    case 'choice':
      return typeof value === 'string' && (property.choices ?? []).includes(value) ? null : `takes one of ${(property.choices ?? []).join(', ')}`
    case 'link': {
      const parsed = LinkLiteral.safeParse(value)
      return parsed.success ? null : parsed.error.issues[0]?.message ?? 'takes a link'
    }
    case 'image':
      return ImageLiteral.safeParse(value).success ? null : 'takes an image from the media library'
    case 'source': {
      const parsed = SourceLiteral.safeParse(value)
      if (!parsed.success) return 'takes a data source with its settings ({ source, parameters })'
      return property.source && parsed.data.source !== property.source ? `takes items of ${property.source} only` : null
    }
    case 'class':
      return ClassId.safeParse(value).success ? null : 'takes a style class'
    case 'data':
      // A registered node type's own value (decision 0014): its JSON shape was checked by the node's schema; the type's
      // own schema (core's block registry) checks the rest.
      return null
  }
}

import type { ComponentInterface, ComponentProperty } from './components'
import { RESERVED_NAMES, type Expression, type ExpressionChecker, type Scope, type ScopeRoot } from './expression'
import { attributeSpec, BINDABLE_ATTRIBUTES, isEventAttribute, isVoid, TAGS, type AttributeSpec } from './html'
import { inputProblem, DEFAULT_MAX_DEPTH, DEFAULT_MAX_NODES, type TreeLimits } from './limits'
import { ClassId, LanguageCode, type NodeId } from './names'
import { placeInside, placementProblem, TOP, type Place, type TreeRules } from './nesting'
import { childLists, NodeTree, SCHEMA_VERSION, type ListName, type StateDeclaration, type TreeNode } from './nodes'
import { urlProblem } from './urls'
import { ImageLiteral, LinkLiteral, SourceName, type JsonValue, type Translated, type Value, type ValueType } from './values'

/** What kind of problem an issue is, for the editor to translate and group. Its `message` says it in English. */
export type IssueCode
  = | 'structure' // the shape is wrong (a missing field, a key that isn't allowed, a wrong type)
    | 'version' // the tree is at another schema version: `migrateTree` first
    | 'too-large' | 'too-deep'
    | 'duplicate-id'
    | 'tag' // a tag that isn't allowed
    | 'attribute' // an attribute the tag doesn't take
    | 'event-attribute' // an `on*` attribute: never allowed
    | 'attribute-value' // a value of the wrong kind or out of range
    | 'url' // a URL refused by the scheme allow-list
    | 'language' // text in a language the site doesn't have, or without the default language
    | 'nesting' // a node where the content rules don't allow it
    | 'interactive' // an interactive element inside another
    | 'void' // children in a void element
    | 'slot' | 'island' | 'component' | 'property' | 'state'
    | 'name' // an Each's item or index name that clashes with a name already in scope
    | 'binding-not-allowed' // a binding where only a literal may stand (`target`, `rel`, a data source)
    | 'binding-unchecked' // a binding without an expression checker to check it (deny by default)
    | 'expression' // the expression checker refused it

/** One problem in a tree: where (a dotted path from the tree's root, and the node), what, and in plain English. */
export interface TreeIssue {
  code: IssueCode
  /** `nodes.0.children.2.attributes.href`. */
  path: string
  /** The node it concerns; absent for problems of the whole tree. */
  nodeId?: NodeId | undefined
  message: string
}

export interface ValidateTreeOptions extends TreeRules, TreeLimits {
  /**
   * The site's languages (decision 0015). With them, every text must have the default language's and may only have
   * these languages'; without them, a text needs at least one language.
   */
  languages?: { default: LanguageCode, others?: readonly LanguageCode[] }
  /** B2's type checker. Without it, every binding is refused (`binding-unchecked`). */
  expressions?: ExpressionChecker
}

export type ValidateTreeResult
  = | { ok: true, tree: NodeTree }
    | { ok: false, issues: TreeIssue[] }

/** Where a list's nodes are in a path: `children`, `then`, `slots.body`. */
const listPath = (list: ListName) => list.startsWith('slot:') ? `slots.${list.slice(5)}` : list

const ID_TOKEN = /^[A-Za-z][\w-]{0,63}$/

/**
 * Checks untrusted input (from the editor, the API or the AI) as a node tree of the current version. Collects every
 * issue instead of stopping at the first; this is the gate before a tree is stored, and the API runs it on every save.
 *
 * Checks, in order:
 * 1. **Size**: the raw input, before any parsing, and no `__proto__` keys (`limits.ts`).
 * 2. **Version**: the current `SCHEMA_VERSION`; an older tree goes through `migrateTree` first (`readTree` does both).
 * 3. **Structure**: the strict schema of `nodes.ts`. On failure those issues are returned alone.
 * 4. **Per node**, walking every list:
 *    - unique ids, the node count and depth;
 *    - nesting (`nesting.ts`): allowed tags, content models, required parents, no interactive element inside another,
 *      slots only in a component's tree, no island in an island, a slot's allowed components;
 *    - elements: allowed attributes per tag, never `on*`, values of the right kind, URLs through the scheme allow-list,
 *      no children in void elements;
 *    - text per language against the site's languages;
 *    - component instances against their component (`components`; without it every instance is refused): known
 *      properties of the right type, required ones set, known slots and variants;
 *    - If, Each, islands: an Each's item and index names don't clash with names in scope, a server island holds no
 *      state, state values fit their type;
 *    - bindings: only where a binding may stand, each passed to `expressions` with the type expected there and the
 *      scope (`expression.ts`), so a binding can't read `visitor` outside an island or `state` outside a client one.
 *
 * Issue messages name what is wrong in plain English, because editors and the AI both read them.
 */
export function validateTree(input: unknown, options: ValidateTreeOptions = {}): ValidateTreeResult {
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH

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
    return { ok: false, issues: parsed.error.issues.map(issue => ({ code: 'structure', path: issue.path.map(String).join('.'), message: issue.message })) }
  }

  // 4. Per node.
  const issues: TreeIssue[] = []
  const seenIds = new Map<string, string>()
  const slotNames = new Map<string, string>()
  let count = 0
  const kind = options.kind ?? 'page'
  const languages = options.languages ? new Set([options.languages.default, ...options.languages.others ?? []]) : null

  const report = (code: IssueCode, path: string, nodeId: string | undefined, message: string) => issues.push({ code, path, nodeId, message })

  const checkText = (text: Translated, path: string, nodeId: string) => {
    if (!languages || !options.languages) return
    for (const code of Object.keys(text)) {
      if (!languages.has(code)) report('language', `${path}.${code}`, nodeId, `The site has no language "${code}"`)
    }
    if (!Object.hasOwn(text, options.languages.default)) report('language', path, nodeId, `Text in the default language (${options.languages.default}) is required`)
  }

  const checkExpression = (expression: Expression, expected: ValueType, scope: Scope, path: string, nodeId: string) => {
    if (!options.expressions) {
      report('binding-unchecked', path, nodeId, 'Bindings cannot be saved without the expression checker')
      return
    }
    const problem = options.expressions(expression, { expected, scope })
    if (problem) report('expression', path, nodeId, problem)
  }

  /** A literal or a binding, for a place expecting `expected`; `literal` checks a literal's value. */
  const checkValue = <T>(value: Value<T>, expected: ValueType, scope: Scope, path: string, nodeId: string, literal: (value: T) => void) => {
    if (value.kind === 'binding') checkExpression(value.expression, expected, scope, `${path}.expression`, nodeId)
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
    if (value.kind === 'binding') {
      if (!BINDABLE_ATTRIBUTES.has(spec.kind)) report('binding-not-allowed', path, nodeId, `${name} cannot be bound; choose its value`)
      else checkExpression(value.expression, ATTRIBUTE_TYPES[spec.kind as keyof typeof ATTRIBUTE_TYPES], scope, `${path}.expression`, nodeId)
      return
    }
    const problem = attributeProblem(spec, value.value)
    if (problem) report(spec.kind === 'url' && typeof value.value === 'string' ? 'url' : 'attribute-value', `${path}.value`, nodeId, `${name}: ${problem}`)
    else if (spec.kind === 'text') checkText(value.value as Translated, `${path}.value`, nodeId)
  }

  const checkProperty = (property: ComponentProperty, name: string, value: Value<JsonValue>, scope: Scope, path: string, nodeId: string) => {
    const expected = PROPERTY_TYPES[property.type]
    if (value.kind === 'binding') {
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
    checkValue(declaration.initial, STATE_TYPES[declaration.type], scope, `${path}.initial`, nodeId, (initial) => {
      const fits = declaration.type === 'list' ? Array.isArray(initial) : typeof initial === (declaration.type === 'text' ? 'string' : declaration.type)
      if (!fits) report('state', `${path}.initial.value`, nodeId, `The state ${name} is a ${declaration.type}; its first value must be one too`)
    })
  }

  /** Names an Each may not take here: the roots and the items and indexes already in scope. */
  const takenNames = (scope: Scope) => new Set<string>([...RESERVED_NAMES, ...scope.items.flatMap(item => item.index ? [item.name, item.index] : [item.name])])

  const visit = (nodes: readonly TreeNode[], place: Place, scope: Scope, basePath: string): void => {
    nodes.forEach((node, index) => {
      const path = `${basePath}.${index}`
      count++

      const first = seenIds.get(node.id)
      if (first !== undefined) report('duplicate-id', `${path}.id`, node.id, `The id "${node.id}" is used twice (also at ${first})`)
      else seenIds.set(node.id, path)

      if (place.depth > maxDepth) report('too-deep', path, node.id, `Nodes may be nested at most ${maxDepth} levels deep`)

      const problem = placementProblem(place, node, options)
      if (problem) report(problem.code, path, node.id, problem.message)

      let inner = scope
      switch (node.type) {
        case 'element': {
          if (!TAGS[node.tag]) return
          for (const [name, value] of Object.entries(node.attributes ?? {})) checkAttribute(node.tag, name, value, scope, `${path}.attributes.${name}`, node.id)
          if (Object.keys(node.attributes ?? {}).length > MAX_ATTRIBUTES) report('attribute', `${path}.attributes`, node.id, `An element may have at most ${MAX_ATTRIBUTES} attributes`)
          if (isVoid(node.tag) && node.children?.length) {
            report('void', `${path}.children`, node.id, `<${node.tag}> cannot contain anything`)
            return
          }
          break
        }
        case 'text':
          checkValue(node.value, 'text', scope, `${path}.value`, node.id, text => checkText(text, `${path}.value.value`, node.id))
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
          checkExpression(node.source.expression, 'list', scope, `${path}.source.expression`, node.id)
          const taken = takenNames(scope)
          if (taken.has(node.item)) report('name', `${path}.item`, node.id, `The name ${node.item} is already in use here; choose another for the items`)
          if (node.index !== undefined && (taken.has(node.index) || node.index === node.item)) report('name', `${path}.index`, node.id, `The name ${node.index} is already in use here; choose another for the position`)
          inner = { ...scope, items: [...scope.items, { name: node.item, index: node.index, nodeId: node.id }] }
          checkExpression(node.key, 'text', inner, `${path}.key`, node.id)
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
          const roots: ScopeRoot[] = [...scope.roots, 'visitor', ...(node.render === 'client' ? ['state' as const] : [])]
          inner = { ...scope, roots, state: node.render === 'client' ? state.map(([name]) => name) : [] }
          break
        }
      }

      for (const [list, children] of childLists(node)) {
        // An Each's `empty` shows when there are no items: its item isn't in scope there.
        const listScope = node.type === 'each' && list === 'empty' ? scope : inner
        visit(children, placeInside(place, node, list, options), listScope, `${path}.${listPath(list)}`)
      }
    })
  }

  const roots: ScopeRoot[] = kind === 'component' ? ['entry', 'site', 'props'] : ['entry', 'site']
  visit(parsed.data.nodes, TOP, { roots, items: [], state: [] }, 'nodes')

  if (count > maxNodes) issues.unshift({ code: 'too-large', path: '', message: `A tree may hold at most ${maxNodes} nodes, this one has ${count}` })
  return issues.length ? { ok: false, issues } : { ok: true, tree: parsed.data }
}

const MAX_ATTRIBUTES = 64

const ATTRIBUTE_TYPES = { text: 'text', string: 'text', url: 'url', number: 'number', boolean: 'boolean' } as const satisfies Partial<Record<AttributeSpec['kind'], ValueType>>
const STATE_TYPES = { text: 'text', number: 'number', boolean: 'boolean', list: 'list' } as const satisfies Record<StateDeclaration['type'], ValueType>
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
  class: null
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

function isTranslated(value: unknown, check: (text: unknown) => boolean): boolean {
  return isObject(value) && Object.keys(value).length > 0 && Object.entries(value).every(([code, text]) => LanguageCode.safeParse(code).success && check(text))
}

const isRichText = (value: unknown) => isObject(value) && value.type === 'doc' && (value.content === undefined || Array.isArray(value.content))

/** Why `value` is not a valid literal for an attribute of this spec, or null. */
export function attributeProblem(spec: AttributeSpec, value: unknown): string | null {
  switch (spec.kind) {
    case 'text':
      return isTranslated(value, text => typeof text === 'string') ? null : 'takes text per language'
    case 'string':
      return typeof value === 'string' && value.length <= (spec.max ?? 2000) ? null : 'takes a string'
    case 'url':
      return typeof value === 'string' ? urlProblem(value, spec.schemes) : 'takes a URL'
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return 'takes a number'
      if (spec.integer && !Number.isInteger(value)) return 'takes a whole number'
      if ((spec.min !== undefined && value < spec.min) || (spec.max !== undefined && value > spec.max)) return `takes a number from ${spec.min ?? '-∞'} to ${spec.max ?? '∞'}`
      return null
    case 'boolean':
      return typeof value === 'boolean' ? null : 'is on or off (true or false)'
    case 'id':
      return typeof value === 'string' && ID_TOKEN.test(value) ? null : 'takes an id: a letter, then letters, digits, - or _'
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
    case 'source':
      return SourceName.safeParse(value).success ? null : 'takes a data source'
    case 'class':
      return ClassId.safeParse(value).success ? null : 'takes a style class'
  }
}

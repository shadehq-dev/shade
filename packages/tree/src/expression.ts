import {
  assignable,
  checkExpression,
  describeType,
  JS_RESERVED,
  knownUrlProblem,
  LINK_SCHEMES,
  readExpression,
  required,
  t,
  type Expected,
  type TypeKind,
  type Expression as ExpressionNode,
  type ExpressionType,
  type ObjectType
} from '@shadestack/expressions'
import * as z from 'zod'
import { OBJECT_MEMBERS } from './names.ts'
import type { SourceLiteral, Value, ValueType } from './values.ts'

/*
 * Expressions in the tree (decision 0014): a binding's expression and an Each's key are `@shadestack/expressions`' AST,
 * stored as it is. This file says what the tree knows of them: the schema (`readExpression`'s strict check), the
 * scope a binding sees where it stands (computed by `validateTree`), and the checker hook that types an expression
 * there. `createExpressionChecker` is that hook, built on the expressions' type checker. Schema version 1 stored
 * `{ expr }` placeholders; `migrations.ts` parses them to the AST.
 */

/** An expression: `{ type: 'path', root: 'entry', keys: ['title'] }`. See `@shadestack/expressions`. */
export type Expression = ExpressionNode

export const Expression: z.ZodType<Expression> = z.custom<Expression>().superRefine((value, context) => {
  const read = readExpression(value)
  if (read.ok) return
  for (const issue of read.issues) context.addIssue({ code: 'custom', message: issue.message, path: issue.path ? issue.path.split('.').map(part => /^\d+$/.test(part) ? Number(part) : part) : [] })
})

/**
 * The names an expression may read at the place it stands, computed by `validateTree` from the tree around it.
 * - `roots`: the always-available data. `entry` (the page's own entry, an item template's item, decision 0013),
 *   `site` and `page` (`PAGE_TYPE`: the page in each language, editor plan C5c) everywhere; `visitor` (the account's allow-listed projection, editor plan rule 2) only inside a
 *   server island, because a static page has no visitor and a client island's content reaches the browser as it is
 *   (it gets the visitor's data only through a server island around the part that shows it); `props` only in a
 *   component's own tree; `state` only inside a client island; `event` (the element an event runs for) only in an
 *   event's actions.
 * - `items`: the enclosing Each nodes' item (and index) names, outermost first, with the Each's node id and source.
 * - `state`: the state the enclosing client island declares, with its types (empty elsewhere).
 */
export interface Scope {
  roots: readonly ScopeRoot[]
  items: readonly ScopeItem[]
  state: readonly ScopeState[]
}

/**
 * The scope's fixed roots. `event` is the element an event's actions run for (`event.value`, `event.checked`), in
 * those actions only.
 */
export const SCOPE_ROOTS = ['entry', 'site', 'page', 'visitor', 'props', 'state', 'event'] as const
export type ScopeRoot = typeof SCOPE_ROOTS[number]

/**
 * Names an Each's item or index may not take: the roots, names kept for roots that may be added, so that adding them
 * later never clashes with a stored tree, the formula bar's words (`true`, `null`), JavaScript's reserved words (an
 * item is a variable in compiled template code), and the members every object has (`constructor`, `toString`…).
 */
export const RESERVED_NAMES: readonly string[] = [...new Set([...SCOPE_ROOTS, 'page', 'locale', 'data', 'sources', ...JS_RESERVED, ...OBJECT_MEMBERS])]

export interface ScopeItem {
  /** The Each's item name: `product` in `product.price`. */
  name: string
  /** The Each's index name, when it declares one. */
  index?: string | undefined
  /** The Each node that brings it into scope. */
  nodeId: string
  /**
   * What the Each loops over, as written: a data source with its parameters (the items are the source's item shape,
   * decision 0005), or a binding whose expression gives a `list` or a `source`, which types the item.
   */
  from: Value<SourceLiteral>
  /**
   * The scope the Each stands in, where `from` is typed. `validateTree` sets it, so `createExpressionChecker` types
   * each loop's item once, however many bindings inside it read it. Without it (a scope written by hand), the item
   * is typed in the scope of the binding that reads it, outside the loops inside it.
   */
  scope?: Scope | undefined
}

/**
 * One piece of a client island's state: its name and type (a list's items are text unless `items` says otherwise; a
 * route's answer is what its route declares, `answer`, and nothing until the route has answered).
 */
export interface ScopeState {
  name: string
  type: 'text' | 'number' | 'boolean' | 'list' | 'answer' | 'account' | 'socket'
  items?: 'text' | 'number' | 'boolean' | 'searchResult' | undefined
  /** For a route's answer: its route, and what it declares it answers. */
  route?: { plugin: string, method: string, route: string } | undefined
  answer?: ExpressionType | undefined
}

/** What a checker found wrong with an expression: a message, and the part of the expression (`args.0`; '' for all of it). */
export interface ExpressionProblem {
  message: string
  at?: string
}

/** Where an expression stands, as `validateTree` tells its checker. */
export interface ExpressionPlace {
  /**
   * The type of value the place needs (a condition a boolean, an `href` a url, an Each's source a list, its key a
   * `key`, a route call's field `data`).
   */
  expected: ValueType
  /** The names it may read (see `Scope`). */
  scope: Scope
  /**
   * The exact type the place keeps, when it has one: a client island's state for `setState`. The value must be that
   * type down to a list's items, and never nothing.
   */
  type?: ExpressionType | undefined
  /** Whether nothing is refused here although `expected` would take it: `navigate`'s target. */
  required?: boolean | undefined
  /**
   * For a URL: the schemes it may use (an attribute's allow-list; links' by default). The URL texts the expression
   * gives that are known when it is saved are checked against them (`knownUrlProblem`); the rest when it runs.
   */
  schemes?: readonly string[] | undefined
}

/**
 * Checks one expression where it stands: passed to `validateTree` (`createExpressionChecker` makes one). Returns its
 * problems in plain English (shown to editors and read by the AI), or null when the expression is fine. See
 * `ExpressionPlace` for what it is told. Without a checker, `validateTree` refuses every binding: nothing unchecked is
 * saved (deny by default).
 */
export type ExpressionChecker = (expression: Expression, place: ExpressionPlace) => string | ExpressionProblem | readonly ExpressionProblem[] | null

/**
 * The types of the data a tree's expressions read, for `createExpressionChecker`. Each is the caller's to know: core
 * (platform step 6) gives the entry's fields from its collection, the site's settings, the visitor's projection and
 * the data sources' item shapes; the website plugin (C5) a component's properties.
 * Absent means nothing can be read from it: deny by default.
 */
export interface TypeEnvironment {
  /** The page's own entry (an item template's item, decision 0013). */
  entry?: ObjectType
  site?: ObjectType
  /** The page itself (`PAGE_TYPE`). */
  page?: ObjectType
  /** The account's allow-listed projection (editor plan rule 2), in server islands only. */
  visitor?: ObjectType
  /** A component's properties, in its own tree (`propertyTypes` maps an interface to them). */
  props?: ObjectType
  /** The item type of a data source written in the tree (decision 0005), or undefined for a source that doesn't exist. */
  sources?: (source: SourceLiteral) => ExpressionType | undefined
  /** The site's translation keys, for `translate`. */
  translations?: readonly string[]
}

/** What each place in the tree accepts (`ValueType`), as the expressions' checker sees it. */
export const EXPECTED: Readonly<Record<ValueType, Expected>> = {
  // A place that shows something shows nothing for an empty value; one that decides something must be given one.
  text: { kinds: ['text', 'url'], empty: true },
  // What a text node shows: text, or a rich text document (rendered from its schema's nodes and marks, B4).
  content: { kinds: ['text', 'url', 'richtext'], empty: true },
  richtext: { kinds: ['richtext'], empty: true },
  number: { kinds: ['number'] },
  boolean: { kinds: ['boolean'] },
  // A link field's value or a media library image where a URL is expected is that link's or image's address,
  // resolved and checked against the place's schemes when rendered (B4).
  url: { kinds: ['url', 'text', 'link', 'image'], empty: true },
  // A text or URL where a link is expected is a link to that URL (checked again when rendered).
  link: { kinds: ['link', 'url', 'text'], empty: true },
  image: { kinds: ['image'], empty: true },
  list: { kinds: ['list', 'source'], empty: true },
  source: { kinds: ['source'] },
  key: { kinds: ['text', 'url', 'number'] },
  data: { kinds: ['text', 'url', 'number', 'boolean', 'date', 'list'], empty: true }
}

const UNAVAILABLE: Record<ScopeRoot, string> = {
  entry: 'entry is not available here',
  site: 'site is not available here',
  page: 'page is not available here',
  visitor: 'The visitor\'s data is only available inside a server island (a client island\'s content reaches the browser as it is)',
  props: 'props are only available in a component\'s own tree',
  state: 'State is only available inside a client island',
  event: 'event is only available in the actions of an event'
}

/** What an event's actions read of the element they run for: its value (an input's text) and whether it is checked. */
export const EVENT_TYPE: ObjectType = t.object({ value: t.text, checked: t.boolean })

/** One of `searchSite`'s results (`SEARCH_RESULT_FIELDS`): what a list state of `searchResult` items holds. */
export const SEARCH_RESULT_TYPE: ObjectType = t.object({ title: t.text, url: t.url, excerpt: t.text })

/**
 * What a binding reads of the page (editor plan C5c): `page.languages`, the page in each of the site's languages it
 * has an address in, the default first: the language's code, its name in that language ("Nederlands"), the page's
 * address in it, and whether it is the page's own language; and `page.language`, the code of the page's own language
 * (the renderer's locale), which a route call sends so a plugin answers in it; and `page.id`, the page's own id, which
 * a route call may send so a plugin knows which page it came from (the forms plugin's "Sent from", batch E3c).
 */
export const PAGE_TYPE: ObjectType = t.object({ id: t.text, language: t.text, languages: t.list(t.object({ code: t.text, name: t.text, url: t.url, current: t.boolean })) })

/** Who is signed in, as an `account` state holds it (the account action's `account`). */
export const ACCOUNT_USER_TYPE: ObjectType = t.object({ name: t.text, email: t.text })

/** What a socket state holds: how the connection is, how many messages came and the last one's type. */
export const SOCKET_TYPE_VALUE: ObjectType = t.object({ status: t.text, count: t.number, type: t.text })

const STATE_TYPES = { text: t.text, number: t.number, boolean: t.boolean, searchResult: SEARCH_RESULT_TYPE } as const

/** A state's type for the checker: a route's answer may be nothing (before it answers, or when its route is unknown). */
export function stateType(state: Pick<ScopeState, 'type' | 'items' | 'answer'>): ExpressionType {
  if (state.type === 'answer') return state.answer ? t.optional(state.answer) : t.null
  if (state.type === 'account') return t.optional(ACCOUNT_USER_TYPE)
  if (state.type === 'socket') return SOCKET_TYPE_VALUE
  return state.type === 'list' ? t.list(STATE_TYPES[state.items ?? 'text']) : STATE_TYPES[state.type]
}

/** A loop's item type, or why it has none. */
type ItemType = { type: ExpressionType } | { problem: string }

/** The kinds a place that keeps exactly `type` takes (text takes a URL too). */
const kindsOf = (type: ExpressionType): Expected['kinds'] => {
  const kind = required(type).kind as TypeKind
  return kind === 'text' ? ['text', 'url'] : [kind]
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/**
 * The checker `validateTree` needs, on `@shadestack/expressions`' type checker: it types each root from `environment`,
 * each loop's item from what the loop goes over, an island's state from its declarations, and checks the expression
 * against what its place expects (`EXPECTED`, or the exact type for state), and the URL texts known when it is saved
 * against the place's schemes (`knownUrlProblem`). A root not in scope where the expression stands is refused with
 * why.
 *
 * Each loop's item is typed once, in the scope its Each stands in (`ScopeItem.scope`), and remembered for the
 * checker's life: checking a binding costs its own size and the number of loops around it, never their expressions
 * again, so a tree of nested loops is checked in time linear in its size.
 */
export function createExpressionChecker(environment: TypeEnvironment = {}): ExpressionChecker {
  const translations = environment.translations ? new Set(environment.translations) : undefined
  const empty = t.object({})
  const items = new WeakMap<ScopeItem, ItemType>()

  /** The roots in scope, and why the others aren't. */
  const rootsOf = (scope: Scope) => {
    const names: Record<string, ExpressionType> = Object.create(null) as Record<string, ExpressionType>
    const unavailable: Record<string, string> = Object.create(null) as Record<string, string>
    for (const root of SCOPE_ROOTS) {
      if (!scope.roots.includes(root)) {
        unavailable[root] = UNAVAILABLE[root]
        continue
      }
      names[root] = root === 'state'
        ? t.object(Object.fromEntries(scope.state.map(state => [state.name, stateType(state)])))
        : root === 'event' ? EVENT_TYPE : environment[root] ?? empty
    }
    return { names, unavailable }
  }

  /** A loop's item type, from what it goes over, typed with these names. */
  const typeItem = (item: ScopeItem, names: Record<string, ExpressionType>, unavailable: Record<string, string>): ItemType => {
    if (item.from.kind === 'literal') {
      const type = environment.sources?.(item.from.value)
      return type ? { type } : { problem: `The data source ${item.from.value.source} is not known, so ${item.name} can't be read` }
    }
    const over = checkExpression(item.from.expression, { names, unavailable, translations }, EXPECTED.list)
    if (over.ok) {
      const list = over.type.kind === 'optional' ? over.type.type : over.type
      if (list.kind === 'list' || list.kind === 'source') return { type: list.item }
    }
    return { problem: `What the loop of ${item.name} goes over has a problem of its own` }
  }

  /** Every name in `scope` with its type: the roots, then each loop's item and index, outermost first. */
  const namesOf = (scope: Scope) => {
    const { names, unavailable } = rootsOf(scope)
    for (const item of scope.items) {
      const typed = item.scope ? itemType(item, item.scope) : typeItem(item, names, unavailable)
      if ('type' in typed) names[item.name] = typed.type
      else unavailable[item.name] = typed.problem
      if (item.index) names[item.index] = t.number
    }
    return { names, unavailable }
  }

  /** A loop's item type in the scope its Each stands in, typed once. */
  const itemType = (item: ScopeItem, outer: Scope): ItemType => {
    let typed = items.get(item)
    if (!typed) {
      const { names, unavailable } = namesOf(outer)
      typed = typeItem(item, names, unavailable)
      items.set(item, typed)
    }
    return typed
  }

  return (expression, { expected, scope, type, required: needed, schemes }) => {
    const { names, unavailable } = namesOf(scope)
    const base = EXPECTED[expected]
    const wanted: Expected = type ? { kinds: kindsOf(type), empty: false } : needed ? { ...base, empty: false } : base
    const result = checkExpression(expression, { names, unavailable, translations }, wanted)
    if (!result.ok) return result.issues.map(issue => ({ message: issue.message, at: issue.path }))
    if (type && !assignable(result.type, type)) return { message: `${capital(describeType(type))} is kept here, not ${describeType(result.type)}` }
    const urls = schemes ?? (expected === 'url' || expected === 'link' ? LINK_SCHEMES : undefined)
    const url = urls ? knownUrlProblem(expression, urls) : null
    return url ? { message: url.message, at: url.at } : null
  }
}

/**
 * A component's properties as the checker types them, from its interface (components.ts): text and choices are text,
 * a toggle is on/off, a link, an image and rich text are what they are. A `source` property's items have the fields of
 * `items[name]`: its source's item shape, when the property names one (`ComponentProperty.source`); else none.
 */
export function propertyTypes(props: Readonly<Record<string, { type: string, required?: boolean }>>, items: Readonly<Record<string, ExpressionType>> = {}): ObjectType {
  const fields: Record<string, ExpressionType> = {}
  for (const [name, property] of Object.entries(props)) {
    const base: ExpressionType = (() => {
      switch (property.type) {
        case 'text':
        case 'choice':
        case 'class': return t.text
        case 'richtext': return t.richtext
        case 'number': return t.number
        case 'toggle': return t.boolean
        case 'link': return t.link
        case 'image': return t.image
        case 'source': return t.source(Object.hasOwn(items, name) ? items[name]! : t.object({}))
        default: return t.null
      }
    })()
    // A property an instance needn't set takes the component's default, so it always has a value.
    fields[name] = base
  }
  return t.object(fields)
}

import * as z from 'zod'
import { OBJECT_MEMBERS } from './names'
import type { SourceLiteral, Value, ValueType } from './values'

/*
 * ┌──────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
 * │ PLACEHOLDER until B2 (decision 0061, "Expressions are a typed tree, never code").                            │
 * │                                                                                                              │
 * │ B1 only needs to know that a binding holds an expression, what type of value the place it stands in expects, │
 * │ and which names are in scope there. What an expression is (paths, operators, ternaries, calls to approved    │
 * │ functions) is B2's to define. Until then an expression is carried as an opaque, size-limited formula text    │
 * │ that nothing in this package reads, parses or evaluates. B2 replaces `Expression` (schema and type) in this  │
 * │ file with its AST, adds a schema version and a migration from `{ expr }` (see migrations.ts), and supplies   │
 * │ the `ExpressionChecker` that `validateTree` calls. Nothing else in the tree's types changes.                 │
 * └──────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
 */

/**
 * An expression (PLACEHOLDER, see above): `{ expr: 'entry.title' }`. Opaque to B1: never evaluated, never parsed.
 * A strict object, so B2's AST can be told apart from it by shape when migrating.
 */
export interface Expression {
  /** The formula as written in the `fx` bar. Opaque until B2. */
  expr: string
}

export const Expression: z.ZodType<Expression> = z.strictObject({
  expr: z.string().min(1).max(2000)
})

/**
 * The names an expression may read at the place it stands, computed by `validateTree` from the tree around it. B2's
 * type checker resolves paths against it; B1 decides only what is in scope where.
 * - `roots`: the always-available data. `entry` (the page's own entry, an item template's item, decision 0021) and
 *   `site` everywhere; `visitor` (the signed-in visitor's allow-listed projection, editor plan rule 2) only inside a
 *   server island, because a static page has no visitor and a client island's content reaches the browser as it is
 *   (it gets the visitor's data only through a server island around the part that shows it); `props` only in a
 *   component's own tree; `state` only inside a client island.
 * - `items`: the enclosing Each nodes' item (and index) names, outermost first, with the Each's node id and source.
 * - `state`: the state names the enclosing client island declares (empty elsewhere).
 */
export interface Scope {
  roots: readonly ScopeRoot[]
  items: readonly ScopeItem[]
  state: readonly string[]
}

/** The scope's fixed roots. */
export const SCOPE_ROOTS = ['entry', 'site', 'visitor', 'props', 'state'] as const
export type ScopeRoot = typeof SCOPE_ROOTS[number]

/**
 * Names an Each's item or index may not take: the roots, names kept for B2's grammar and roots it may add, so that
 * adding them later never clashes with a stored tree, and the members every object has (`constructor`, `toString`…),
 * which a scope kept as a record would otherwise find.
 */
export const RESERVED_NAMES: readonly string[] = [...SCOPE_ROOTS, 'page', 'locale', 'data', 'sources', 'true', 'false', 'null', ...OBJECT_MEMBERS]

export interface ScopeItem {
  /** The Each's item name: `product` in `product.price`. */
  name: string
  /** The Each's index name, when it declares one. */
  index?: string | undefined
  /** The Each node that brings it into scope. */
  nodeId: string
  /**
   * What the Each loops over, as written: a data source with its parameters (the items are the source's item shape,
   * decision 0013), or a binding whose expression gives a `list` or a `source`. B2 types the item from it.
   */
  from: Value<SourceLiteral>
}

/**
 * Checks one expression where it stands: B2's type checker, passed to `validateTree`. Returns a problem in plain
 * English (shown to editors and read by the AI), or null when the expression is fine.
 * - `expected`: the type of value the place needs (a condition a boolean, an `href` a url, an Each's source a list).
 *   An expression of another type is accepted when `acceptsValue(expected, actual)` (values.ts): a `source` where a
 *   `list` is expected, so an Each can loop over a component's `source` property;
 * - `scope`: the names it may read (see `Scope`).
 * Without a checker, `validateTree` refuses every binding: nothing unchecked is saved (deny by default).
 */
export type ExpressionChecker = (expression: Expression, context: { expected: ValueType, scope: Scope }) => string | null

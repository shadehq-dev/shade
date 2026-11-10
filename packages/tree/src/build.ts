import { binary, call, lit, not, parseFormula, path, type Expression } from '@shadestack/expressions'
import type { EventHandler } from './events.ts'
import { SCHEMA_VERSION, type NodeTree, type TreeNode } from './nodes.ts'
import type { Translated } from './values.ts'

/*
 * `@shadestack/tree/build`: short builders for trees written in code (review rendering 3), the starter components
 * plugins give and tests. Each node is built as the tree stores it; nothing is checked here: `validateTree` or
 * `validateComponent` checks what was built (the plugin SDK's `checkStarter` in a plugin's tests). A formula is given as
 * an expression (`path('entry', 'title')`) or as the formula bar's text (`'entry.title'`).
 */

export { binary, call, lit, not, path }

/** An expression as the tree stores it, or its text as the formula bar takes it. */
export type Formula = Expression | string

/** An expression from the formula bar's text. Formulas written in code are fixed: one that doesn't parse throws. */
export function formula(text: string): Expression {
  const parsed = parseFormula(text)
  if (!parsed.ok) throw new Error(`The formula "${text}": ${parsed.problem.message}`)
  return parsed.expression
}

const expression = (value: Formula): Expression => (typeof value === 'string' ? formula(value) : value)

/** A literal value, as attributes, properties and texts hold one. */
export const literal = <T>(value: T) => ({ kind: 'literal' as const, value })
/** A value read from a formula. */
export const bound = (value: Formula) => ({ kind: 'binding' as const, expression: expression(value) })

/** A node tree of the current schema version. */
export const tree = (...nodes: TreeNode[]): NodeTree => ({ version: SCHEMA_VERSION, nodes })

/** An element: its children, then its attributes (values: `literal` and `bound`) and its events. */
export const el = (id: string, tag: string, children: TreeNode[] = [], attributes?: Record<string, unknown>, events?: readonly EventHandler[] | readonly unknown[]): TreeNode =>
  ({ id, type: 'element', tag, ...(attributes ? { attributes } : {}), ...(events ? { events } : {}), children }) as TreeNode

/** A fixed text, in each language it is written in. */
export const words = (id: string, value: Translated): TreeNode => ({ id, type: 'text', value: literal(value) }) as TreeNode

/** A text read from a formula. */
export const show = (id: string, value: Formula): TreeNode => ({ id, type: 'text', value: bound(value) }) as TreeNode

/** `then` while `condition` holds, else `otherwise`. */
export const when = (id: string, condition: Formula, then: TreeNode[], otherwise?: TreeNode[]): TreeNode =>
  ({ id, type: 'if', condition: bound(condition), then, ...(otherwise ? { else: otherwise } : {}) }) as TreeNode

/** `children` for each item of `source`, as `item`, keyed by `key`; `empty` when there are none. */
export const each = (id: string, source: Formula, item: string, key: Formula, children: TreeNode[], empty?: TreeNode[]): TreeNode =>
  ({ id, type: 'each', source: bound(source), item, key: expression(key), children, ...(empty ? { empty } : {}) }) as unknown as TreeNode

/** Where an instance's content for slot `name` goes, in a component's own tree; `fallback` when it gives none. */
export const slot = (id: string, name: string, fallback: TreeNode[] = []): TreeNode => ({ id, type: 'slot', name, fallback }) as TreeNode

/** An instance of `component`: its properties (plain values become literals) and its slots' content. */
export const use = (id: string, component: string, props: Record<string, unknown> = {}, slots?: Record<string, TreeNode[]>): TreeNode => ({
  id,
  type: 'component',
  component,
  props: Object.fromEntries(Object.entries(props).map(([name, value]) => [name, isValue(value) ? value : literal(value)])),
  ...(slots ? { slots } : {})
}) as TreeNode

const isValue = (value: unknown): boolean =>
  !!value && typeof value === 'object' && ((value as { kind?: unknown }).kind === 'literal' || (value as { kind?: unknown }).kind === 'binding')

/** An event handler: what happens on `event`. */
export const on = (event: string, ...actions: unknown[]) => ({ on: event, actions })

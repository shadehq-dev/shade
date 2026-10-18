import type { ExpressionChecker } from './expression'
import type { AttributeLiteral, ElementNode, NodeTree, TextNode, TreeNode } from './nodes'
import { SCHEMA_VERSION } from './nodes'
import type { Translated, Value } from './values'

// Builders for the package's tests: short trees that read like the HTML they stand for.

let counter = 0
const nextId = () => `n${++counter}`

export const tree = (...nodes: TreeNode[]): NodeTree => ({ version: SCHEMA_VERSION, nodes })

export const lit = <T>(value: T): Value<T> => ({ kind: 'literal', value })
export const bound = (expr: string): Value<never> => ({ kind: 'binding', expression: { expr } })

export function text(value: string | Translated | Value<Translated>, id = nextId()): TextNode {
  const v: Value<Translated> = typeof value === 'string' ? lit({ en: value }) : 'kind' in value ? value as Value<Translated> : lit(value as Translated)
  return { id, type: 'text', value: v }
}

export function el(tag: string, attributes: Record<string, AttributeLiteral | Value<AttributeLiteral>> = {}, children?: TreeNode[], id = nextId()): ElementNode {
  const wrapped = Object.fromEntries(Object.entries(attributes).map(([name, value]) => [
    name,
    value && typeof value === 'object' && 'kind' in value && (value.kind === 'literal' || value.kind === 'binding') ? value as Value<AttributeLiteral> : lit(value as AttributeLiteral)
  ]))
  return { id, type: 'element', tag, ...(Object.keys(wrapped).length ? { attributes: wrapped } : {}), ...(children ? { children } : {}) }
}

/**
 * A stand-in for B2's checker: reads `expr` as a dotted path and accepts it when its first part is in scope (a root, an
 * Each's item or index), and `state.x` only when the island declares `x`. Records what each call expected.
 */
export function pathChecker(): ExpressionChecker & { calls: { expr: string, expected: string }[] } {
  const calls: { expr: string, expected: string }[] = []
  const check: ExpressionChecker = (expression, { expected, scope }) => {
    calls.push({ expr: expression.expr, expected })
    const [root, next] = expression.expr.split('.')
    const names = new Set<string>([...scope.roots, ...scope.items.flatMap(item => item.index ? [item.name, item.index] : [item.name])])
    if (!root || !names.has(root)) return `${root} is not available here`
    if (root === 'state' && (!next || !scope.state.includes(next))) return `There is no state ${next}`
    return null
  }
  return Object.assign(check, { calls })
}

import { expressionParts, parseFormula, printFormula } from '@shadestack/expressions'
import type { Expression, ExpressionChecker } from '../../src/expression.ts'
import type { AttributeLiteral, ElementNode, NodeTree, TextNode, TreeNode } from '../../src/nodes.ts'
import { SCHEMA_VERSION } from '../../src/nodes.ts'
import type { Translated, Value } from '../../src/values.ts'

// Builders for the package's tests: short trees that read like the HTML they stand for.

let counter = 0
const nextId = () => `n${++counter}`

export const tree = (...nodes: TreeNode[]): NodeTree => ({ version: SCHEMA_VERSION, nodes })

export const lit = <T>(value: T): Value<T> => ({ kind: 'literal', value })
/** An expression from the formula bar's text: `ex('entry.title')`. */
export function ex(formula: string): Expression {
  const parsed = parseFormula(formula)
  if (!parsed.ok) throw new Error(`${formula}: ${parsed.problem.message}`)
  return parsed.expression
}

export const bound = (formula: string): Value<never> => ({ kind: 'binding', expression: ex(formula) })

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
 * A stand-in for the expressions' checker, for tests of the tree's scoping: accepts an expression when every name it
 * reads is in scope (a root, an Each's item or index), and `state.x` only when the island declares `x`. Records what
 * each call expected, with the expression printed as the formula bar writes it.
 */
export function pathChecker(): ExpressionChecker & { calls: { expr: string, expected: string }[] } {
  const calls: { expr: string, expected: string }[] = []
  const check: ExpressionChecker = (expression, { expected, scope }) => {
    calls.push({ expr: printFormula(expression), expected })
    const names = new Set<string>([...scope.roots, ...scope.items.flatMap(item => item.index ? [item.name, item.index] : [item.name])])
    for (const { node } of expressionParts(expression)) {
      if (node.type !== 'path') continue
      if (!names.has(node.root)) return `${node.root} is not available here`
      const next = node.keys[0]
      if (node.root === 'state' && (!next || !scope.state.some(state => state.name === next))) return `There is no state ${next}`
    }
    return null
  }
  return Object.assign(check, { calls })
}

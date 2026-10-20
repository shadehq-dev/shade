import { parseFormula, type Expression } from '@shadestack/expressions'
import { SCHEMA_VERSION, type AttributeLiteral, type EventHandler, type NodeTree, type TreeNode, type Value } from '@shadestack/tree'

// Builders for the package's tests and the conformance fixtures: short trees that read like the HTML they stand for.

export const tree = (...nodes: TreeNode[]): NodeTree => ({ version: SCHEMA_VERSION, nodes })

export const lit = <T>(value: T): Value<T> => ({ kind: 'literal', value })

/** An expression from the formula bar's text: `ex('entry.title')`. */
export function ex(formula: string): Expression {
  const parsed = parseFormula(formula)
  if (!parsed.ok) throw new Error(`${formula}: ${parsed.problem.message}`)
  return parsed.expression
}

export const bound = (formula: string): Value<never> => ({ kind: 'binding', expression: ex(formula) })

export const text = (id: string, value: string | Record<string, string> | Value<never>): TreeNode => ({
  id,
  type: 'text',
  value: typeof value === 'string' ? lit({ en: value }) : 'kind' in value ? value as Value<Record<string, string>> : lit(value as Record<string, string>)
})

const isValue = (value: unknown): value is Value<AttributeLiteral> =>
  !!value && typeof value === 'object' && 'kind' in value && ((value as { kind: unknown }).kind === 'literal' || (value as { kind: unknown }).kind === 'binding')

export function el(id: string, tag: string, attributes: Record<string, AttributeLiteral | Value<AttributeLiteral>> = {}, children?: TreeNode[], extra: { classes?: string[], events?: EventHandler[] } = {}): TreeNode {
  const wrapped = Object.fromEntries(Object.entries(attributes).map(([name, value]) => [name, isValue(value) ? value : lit(value)]))
  return {
    id,
    type: 'element',
    tag,
    ...(Object.keys(wrapped).length ? { attributes: wrapped } : {}),
    ...(extra.classes ? { classes: extra.classes } : {}),
    ...(extra.events ? { events: extra.events } : {}),
    ...(children ? { children } : {})
  } as TreeNode
}

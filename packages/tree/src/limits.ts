import { MAX_JSON_DEPTH, MAX_JSON_VALUES } from '@shadestack/expressions'

/*
 * Size limits, checked on the raw input before any schema reads it. A tree arrives from the editor, the API or the
 * AI; a deeply nested or huge one must be refused cheaply, without recursion that a crafted input could overflow.
 * The expressions in it (decision 0014) have their own, tighter limits (`readExpression`), so this check allows for
 * one expression's depth and size on top of the nodes'.
 */

export interface TreeLimits {
  /** The most nodes in one tree. Default 5000. */
  maxNodes?: number
  /** The deepest a node may be (0 = top level). Default 64. */
  maxDepth?: number
  /**
   * The most expression parts (`@shadestack/expressions`' nodes) in all of a tree's bindings, keys and actions together.
   * Default 50,000. Checking expressions is the costliest part of `validateTree`; this bounds it on top of the size
   * check, so a tree within the node limits can't make a save or a read spend seconds of CPU.
   */
  maxExpressionParts?: number
}

export const DEFAULT_MAX_NODES = 5000
export const DEFAULT_MAX_DEPTH = 64
export const DEFAULT_MAX_EXPRESSION_PARTS = 50_000

/** JSON levels one node level may take (node → list → node, with values and slots in between). */
const LEVELS_PER_NODE = 4
/** JSON values one node may hold on average before the input counts as too large. */
const VALUES_PER_NODE = 64

/**
 * Why `input` can't be read as a tree, or null: too large or too deep (generous: the exact node count and depth are
 * checked after parsing), or holding a `__proto__` key, which schemas would silently drop and careless code could
 * turn into a prototype change. Iterative, so it never overflows the stack, and stops at the first problem.
 */
export function inputProblem(input: unknown, limits: TreeLimits = {}): { code: 'too-large' | 'structure', message: string, key?: string } | null {
  const maxNodes = limits.maxNodes ?? DEFAULT_MAX_NODES
  const maxDepth = limits.maxDepth ?? DEFAULT_MAX_DEPTH
  // An event's action list holds an expression three levels below the element's (events, a handler, its actions).
  const depthLimit = (maxDepth + 2) * LEVELS_PER_NODE + MAX_JSON_DEPTH + 8
  const valueLimit = (maxNodes + 1) * VALUES_PER_NODE + MAX_JSON_VALUES
  const stack: { value: unknown, depth: number }[] = [{ value: input, depth: 0 }]
  let values = 0
  while (stack.length) {
    const { value, depth } = stack.pop()!
    if (++values > valueLimit) return { code: 'too-large', message: `The tree is too large (more than ${maxNodes} nodes)` }
    if (value === null || typeof value !== 'object') continue
    if (depth > depthLimit) return { code: 'too-large', message: `The tree is nested too deeply (more than ${maxDepth} levels)` }
    if (!Array.isArray(value) && Object.hasOwn(value, '__proto__')) return { code: 'structure', message: 'A tree cannot hold the key __proto__', key: 'tree.errors.protoKey' }
    for (const child of Array.isArray(value) ? value : Object.values(value)) stack.push({ value: child, depth: depth + 1 })
  }
  return null
}

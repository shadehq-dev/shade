import { readExpression, type BinaryOperator, type Expression } from './ast.ts'
import { ExpressionError } from './errors.ts'
import type { Runtime } from './runtime.ts'
import { isRecord } from './values.ts'

/*
 * The interpreter: the one place an expression is evaluated outside compiled template code, shared by the rendering
 * core on the server (B4), the editor's live values (C4) and the client islands' runtime. It walks the tree and calls
 * the runtime (runtime.ts) for every operator and function, as compiled code does. No `eval`, no `new Function`, no
 * property lookup beyond own fields of plain records: an expression can only read the values it is given.
 */

/**
 * The values an expression reads, by root name: `{ entry, site, product, position }`. A record; each root is read by
 * own key, so a root named `constructor` (which the AST refuses anyway) finds nothing.
 */
export type ScopeValues = Readonly<Record<string, unknown>>

const BINARY: Record<Exclude<BinaryOperator, '&&' | '||' | '??'>, keyof Runtime> = {
  '==': 'eq',
  '!=': 'ne',
  '<': 'lt',
  '<=': 'le',
  '>': 'gt',
  '>=': 'ge',
  '+': 'add',
  '-': 'sub',
  '*': 'mul',
  '/': 'div',
  '%': 'mod'
}

/**
 * The value of `expression` for `values`, in the runtime's language (`createRuntime`). Checks the expression first
 * (`readExpression`: untrusted input is refused, not run), then evaluates it. Throws `ExpressionError` with the
 * `path` of the part that failed; never falls back to a value of its own.
 */
export function evaluate(expression: unknown, values: ScopeValues, runtime: Runtime): unknown {
  const read = readExpression(expression)
  if (!read.ok) {
    const first = read.issues[0]!
    throw new ExpressionError('structure', first.message, first.path)
  }
  if (!isRecord(values)) throw new ExpressionError('data', 'The values an expression reads are a plain record')
  return run(read.expression, values, runtime, '')
}

const join = (path: string, key: string) => path ? `${path}.${key}` : key

/** Depth is bounded by `LIMITS.depth` (checked above), so the recursion is too. */
function run(node: Expression, values: ScopeValues, runtime: Runtime, path: string): unknown {
  /** An on/off operand, an error pointing at the operand when it isn't one. */
  const truth = (operand: Expression, key: string): boolean => {
    const at = join(path, key)
    const value = run(operand, values, runtime, at)
    try {
      return runtime.test(value)
    } catch (error) {
      throw error instanceof ExpressionError ? error.at(at) : error
    }
  }
  try {
    switch (node.type) {
      case 'literal':
        return node.value
      case 'path': {
        const root = Object.hasOwn(values, node.root) ? values[node.root] : undefined
        return runtime.path(node.root, root, ...node.keys)
      }
      case 'member':
        return runtime.get(run(node.object, values, runtime, join(path, 'object')), ...node.keys)
      case 'unary':
        return node.operator === '!' ? !truth(node.operand, 'operand') : runtime.neg(run(node.operand, values, runtime, join(path, 'operand')))
      case 'binary': {
        switch (node.operator) {
          case '&&': return truth(node.left, 'left') && truth(node.right, 'right')
          case '||': return truth(node.left, 'left') || truth(node.right, 'right')
          case '??': return run(node.left, values, runtime, join(path, 'left')) ?? run(node.right, values, runtime, join(path, 'right'))
          default: {
            const left = run(node.left, values, runtime, join(path, 'left'))
            const right = run(node.right, values, runtime, join(path, 'right'))
            return (runtime[BINARY[node.operator]] as (a: unknown, b: unknown) => unknown)(left, right)
          }
        }
      }
      case 'conditional':
        return truth(node.test, 'test')
          ? run(node.then, values, runtime, join(path, 'then'))
          : run(node.else, values, runtime, join(path, 'else'))
      case 'call':
        return runtime.call(node.name, ...node.args.map((arg, index) => run(arg, values, runtime, join(path, `args.${index}`))))
    }
  } catch (error) {
    if (error instanceof ExpressionError) throw error.at(path)
    throw error
  }
}

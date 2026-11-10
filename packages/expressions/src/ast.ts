import { nameProblem } from './names.ts'

/*
 * An expression is a small typed tree, stored as plain JSON in the page tree (decision 0014). Never code: nothing in
 * this package turns text into something JavaScript runs. Seven node types:
 *
 * | Node          | Is                                                | Written            |
 * | ------------- | ------------------------------------------------- | ------------------ |
 * | `literal`     | a text, number, on/off or nothing                 | `'Hello'`, `3`     |
 * | `path`        | a name in scope and the fields read from it       | `entry.title`      |
 * | `member`      | fields read from what a call or ternary gives     | `first(xs).name`   |
 * | `unary`       | `!` (not) or `-` (minus)                          | `!state.open`      |
 * | `binary`      | an operator between two expressions               | `item.price * 2`   |
 * | `conditional` | a ternary                                         | `a ? 'x' : 'y'`    |
 * | `call`        | one of the approved functions (`functions.ts`)    | `upper(site.name)` |
 *
 * The shapes are strict and canonical, so one expression has one tree and the formula bar's text prints back to the
 * same tree it was parsed from: a negative number is a literal (`-5`, never minus applied to `5`), and a `member`
 * reads only from a call, a ternary or an operator (`entry.title` is always a `path`).
 */

export type LiteralValue = string | number | boolean | null

export interface LiteralNode { type: 'literal', value: LiteralValue }
export interface PathNode { type: 'path', root: string, keys: string[] }
export interface MemberNode { type: 'member', object: Expression, keys: string[] }
export interface UnaryNode { type: 'unary', operator: UnaryOperator, operand: Expression }
export interface BinaryNode { type: 'binary', operator: BinaryOperator, left: Expression, right: Expression }
export interface ConditionalNode { type: 'conditional', test: Expression, then: Expression, else: Expression }
export interface CallNode { type: 'call', name: string, args: Expression[] }

/** Any expression. Narrow on `type`. */
export type Expression = LiteralNode | PathNode | MemberNode | UnaryNode | BinaryNode | ConditionalNode | CallNode
export type ExpressionNodeType = Expression['type']

export const UNARY_OPERATORS = ['!', '-'] as const
export type UnaryOperator = typeof UNARY_OPERATORS[number]

export const BINARY_OPERATORS = ['==', '!=', '<', '<=', '>', '>=', '&&', '||', '??', '+', '-', '*', '/', '%'] as const
export type BinaryOperator = typeof BINARY_OPERATORS[number]

/** Limits on one expression, checked before anything reads it. */
export const LIMITS = {
  /** The most nodes in one expression. */
  nodes: 256,
  /** The deepest a node may be (0 = the top). */
  depth: 32,
  /** The most characters of a formula in the `fx` bar. */
  formula: 2000,
  /** The most characters of one text literal. */
  text: 1000,
  /** The most fields one path or member reads. */
  keys: 8,
  /** The most arguments one call takes. */
  args: 8,
  /** The most characters a text an expression computes may have (joins and concatenations included). */
  result: 100_000
} as const

/**
 * The most JSON levels one expression takes when stored (a call's argument is two: the list and the node), so the
 * tree's raw size check can allow for it.
 */
export const MAX_JSON_DEPTH = LIMITS.depth * 2 + 4
/** The most JSON values one expression holds when stored. */
export const MAX_JSON_VALUES = LIMITS.nodes * (LIMITS.keys + 4)

/** One problem with an expression: where (a dotted path inside the expression, '' for its top), and what. */
export interface ExpressionIssue {
  code: IssueCode
  /** `args.1.left`: the node it concerns, from the expression's top. */
  path: string
  message: string
}

export type IssueCode
  = | 'structure' // not an expression: a missing or unknown key, a wrong type, a reserved name
    | 'too-large' // past `LIMITS`
    | 'syntax' // the formula bar's text doesn't parse
    | 'unknown-name' // a root not in scope
    | 'not-available' // a root that exists, but not here (the visitor outside a server island)
    | 'unknown-field' // a field the type doesn't have
    | 'unknown-function'
    | 'arguments' // the wrong number or type of arguments
    | 'type' // a value of the wrong type for its operator or place
    | 'empty' // a value that may be empty where one is needed

export type ReadExpressionResult = { ok: true, expression: Expression } | { ok: false, issues: ExpressionIssue[] }

const KEYS: Record<ExpressionNodeType, readonly string[]> = {
  literal: ['type', 'value'],
  path: ['type', 'root', 'keys'],
  member: ['type', 'object', 'keys'],
  unary: ['type', 'operator', 'operand'],
  binary: ['type', 'operator', 'left', 'right'],
  conditional: ['type', 'test', 'then', 'else'],
  call: ['type', 'name', 'args']
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

const join = (path: string, key: string | number) => path ? `${path}.${key}` : String(key)

/**
 * Checks untrusted input (the page tree, the editor, the AI, an API call) as an expression: strict shapes, names that
 * never reach a prototype, the canonical forms, and `LIMITS`. Iterative, so no input overflows the stack; stops at
 * the first problem of size, collects the rest. Everything that reads an expression (the checker, the interpreter, the
 * compilers, the printer) runs it first.
 */
export function readExpression(input: unknown): ReadExpressionResult {
  const issues: ExpressionIssue[] = []
  const issue = (code: IssueCode, path: string, message: string) => {
    issues.push({ code, path, message })
  }
  const stack: { value: unknown, path: string, depth: number }[] = [{ value: input, path: '', depth: 0 }]
  let count = 0
  while (stack.length) {
    const { value, path, depth } = stack.pop()!
    if (++count > LIMITS.nodes) return { ok: false, issues: [{ code: 'too-large', path: '', message: `An expression may have at most ${LIMITS.nodes} parts` }] }
    if (depth > LIMITS.depth) return { ok: false, issues: [{ code: 'too-large', path, message: `An expression may be nested at most ${LIMITS.depth} levels deep` }] }
    if (!isPlainObject(value)) {
      issue('structure', path, 'An expression part is an object with a type')
      continue
    }
    const type = value.type
    if (typeof type !== 'string' || !Object.hasOwn(KEYS, type)) {
      issue('structure', join(path, 'type'), `Unknown expression part ${JSON.stringify(type)?.slice(0, 40)}`)
      continue
    }
    const allowed = KEYS[type as ExpressionNodeType]
    const keys = Object.keys(value)
    const extra = keys.find(key => !allowed.includes(key))
    const missing = allowed.find(key => !Object.hasOwn(value, key))
    if (extra !== undefined || Object.hasOwn(value, '__proto__')) {
      issue('structure', join(path, extra ?? '__proto__'), `A ${type} has no ${extra ?? '__proto__'}`)
      continue
    }
    if (missing !== undefined) {
      issue('structure', join(path, missing), `A ${type} needs its ${missing}`)
      continue
    }
    const push = (key: string) => stack.push({ value: value[key], path: join(path, key), depth: depth + 1 })
    const readKeys = (list: unknown, needOne: boolean) => {
      if (!Array.isArray(list) || list.length > LIMITS.keys || (needOne && !list.length)) {
        issue(list && Array.isArray(list) && list.length > LIMITS.keys ? 'too-large' : 'structure', join(path, 'keys'), `Read ${needOne ? '1' : '0'} to ${LIMITS.keys} fields`)
        return
      }
      list.forEach((key, index) => {
        const problem = nameProblem(key, 'field')
        if (problem) issue('structure', join(join(path, 'keys'), index), problem)
      })
    }
    switch (type as ExpressionNodeType) {
      case 'literal': {
        const literal = value.value
        if (typeof literal === 'string') {
          if (literal.length > LIMITS.text) issue('too-large', join(path, 'value'), `A text in an expression has at most ${LIMITS.text} characters`)
        } else if (typeof literal === 'number') {
          if (!Number.isFinite(literal)) issue('structure', join(path, 'value'), 'A number must be finite')
          else if (Object.is(literal, -0)) issue('structure', join(path, 'value'), 'Write 0, not -0')
        } else if (literal !== null && typeof literal !== 'boolean') {
          issue('structure', join(path, 'value'), 'A literal is a text, a number, true, false or null')
        }
        break
      }
      case 'path': {
        const problem = nameProblem(value.root, 'root')
        if (problem) issue('structure', join(path, 'root'), problem)
        readKeys(value.keys, false)
        break
      }
      case 'member': {
        readKeys(value.keys, true)
        const object = value.object
        const objectType = isPlainObject(object) ? object.type : undefined
        if (objectType === 'path' || objectType === 'member' || objectType === 'literal') {
          issue('structure', join(path, 'object'), 'Fields of a name are read with a path; a member reads from a call, a ternary or an operator')
        }
        push('object')
        break
      }
      case 'unary': {
        if (!(UNARY_OPERATORS as readonly unknown[]).includes(value.operator)) issue('structure', join(path, 'operator'), `Unknown operator ${String(value.operator).slice(0, 8)}`)
        const operand = value.operand
        if (value.operator === '-' && isPlainObject(operand) && operand.type === 'literal' && typeof operand.value === 'number') {
          issue('structure', join(path, 'operand'), 'A negative number is a literal of its own')
        }
        push('operand')
        break
      }
      case 'binary':
        if (!(BINARY_OPERATORS as readonly unknown[]).includes(value.operator)) issue('structure', join(path, 'operator'), `Unknown operator ${String(value.operator).slice(0, 8)}`)
        push('right')
        push('left')
        break
      case 'conditional':
        push('else')
        push('then')
        push('test')
        break
      case 'call': {
        const problem = nameProblem(value.name, 'function')
        if (problem) issue('structure', join(path, 'name'), problem)
        const args = value.args
        if (!Array.isArray(args) || args.length > LIMITS.args) {
          issue(Array.isArray(args) ? 'too-large' : 'structure', join(path, 'args'), `A call takes 0 to ${LIMITS.args} arguments`)
          break
        }
        for (let index = args.length - 1; index >= 0; index--) stack.push({ value: args[index], path: join(join(path, 'args'), index), depth: depth + 1 })
        break
      }
    }
  }
  return issues.length ? { ok: false, issues } : { ok: true, expression: input as Expression }
}

/** Whether `input` is a well-formed expression (`readExpression` without the issues). */
export const isExpression = (input: unknown): input is Expression => readExpression(input).ok

/** The expression's parts with their paths, parents before children. Iterative; the input is a checked expression. */
export function expressionParts(expression: Expression): { node: Expression, path: string }[] {
  const out: { node: Expression, path: string }[] = []
  const stack: { node: Expression, path: string }[] = [{ node: expression, path: '' }]
  while (stack.length) {
    const part = stack.pop()!
    out.push(part)
    for (const [key, child] of childrenOf(part.node).toReversed()) stack.push({ node: child, path: join(part.path, key) })
  }
  return out
}

/** A node's direct children, each with its key (`left`, `args.0`). */
export function childrenOf(node: Expression): [string, Expression][] {
  switch (node.type) {
    case 'literal':
    case 'path': return []
    case 'member': return [['object', node.object]]
    case 'unary': return [['operand', node.operand]]
    case 'binary': return [['left', node.left], ['right', node.right]]
    case 'conditional': return [['test', node.test], ['then', node.then], ['else', node.else]]
    case 'call': return node.args.map((arg, index) => [`args.${index}`, arg])
  }
}

// Builders, for code and tests that write expressions by hand.
export const lit = (value: LiteralValue): LiteralNode => ({ type: 'literal', value })
export const path = (root: string, ...keys: string[]): PathNode => ({ type: 'path', root, keys })
export const call = (name: string, ...args: Expression[]): CallNode => ({ type: 'call', name, args })
export const binary = (operator: BinaryOperator, left: Expression, right: Expression): BinaryNode => ({ type: 'binary', operator, left, right })
export const not = (operand: Expression): UnaryNode => ({ type: 'unary', operator: '!', operand })
export const conditional = (test: Expression, then: Expression, otherwise: Expression): ConditionalNode => ({ type: 'conditional', test, then, else: otherwise })

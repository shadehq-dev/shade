import { readExpression, type Expression, type ExpressionIssue, type IssueCode } from './ast.ts'
import { findFunction, FUNCTIONS, hint } from './functions.ts'
import { describeExpected, describeType, fits, mayBeEmpty, optional, required, t, unify, type Expected, type ExpressionType } from './types.ts'

/*
 * The type checker: what an expression gives, for the names in scope where it stands, and whether that fits the
 * place. Run when a tree is saved (through `@shadestack/tree`'s `validateTree`) and as the formula bar is typed in, so
 * an expression that would fail on the page is refused before it gets there. Every issue points at the part of the
 * expression it concerns (`path`), and says in plain English what is wrong and, where it can, how to fix it.
 */

/**
 * The names an expression may read where it stands, with their types: `entry`, `site`, `visitor`, `props`, `state`
 * and each enclosing loop's item and index. `unavailable` names roots that exist elsewhere but not here, with why
 * (the visitor outside a server island), so the message says so instead of "unknown name".
 */
export interface TypeScope {
  names: Readonly<Record<string, ExpressionType>>
  unavailable?: Readonly<Record<string, string>>
  /** The site's translation keys, for `translate`. Without them, every `translate` is refused. */
  translations?: ReadonlySet<string>
}

export type CheckResult = { ok: true, type: ExpressionType } | { ok: false, issues: ExpressionIssue[] }

const join = (path: string, key: string) => path ? `${path}.${key}` : key

/** The closest of `names` to `name`, for "did you mean". */
export function closest(name: string, names: Iterable<string>): string | undefined {
  let best: string | undefined
  let score = Math.max(2, Math.floor(name.length / 3)) + 1
  for (const candidate of names) {
    const distance = editDistance(name.toLowerCase(), candidate.toLowerCase())
    if (distance < score) {
      score = distance
      best = candidate
    }
  }
  return best
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 99
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    previous = current
  }
  return previous[b.length]!
}

const suggest = (name: string, names: Iterable<string>) => {
  const match = closest(name, names)
  return match ? `; did you mean ${match}?` : ''
}

const COMPARABLE = ['text', 'url', 'number', 'boolean', 'date'] as const

/**
 * Checks `expression` (untrusted: `readExpression` runs first) against `scope`, and, when `expected` is given,
 * whether what it gives fits there. Collects every issue it can without cascading: a part that is wrong is not
 * reported again by the parts around it.
 */
export function checkExpression(expression: unknown, scope: TypeScope, expected?: Expected): CheckResult {
  const read = readExpression(expression)
  if (!read.ok) return read
  const issues: ExpressionIssue[] = []
  const report = (code: IssueCode, path: string, message: string): null => {
    issues.push({ code, path, message })
    return null
  }

  /** Reads `keys` from a value of `type`, the way the runtime does: through nothing gives nothing. */
  const readFields = (type: ExpressionType, keys: readonly string[], what: string, path: string): ExpressionType | null => {
    let current = type
    let name = what
    let empty = false
    for (const key of keys) {
      if (current.kind === 'optional') {
        empty = true
        current = current.type
      }
      if (current.kind === 'null') return report('type', path, `${name} is always nothing; it has no field ${key}`)
      if (current.kind !== 'object') return report('type', path, `${name} is ${describeType(current)}, which has no fields to read (${key})${current.kind === 'list' ? '; use first(…), last(…) or a loop' : ''}`)
      if (!Object.hasOwn(current.fields, key)) return report('unknown-field', path, `${name} has no field ${key}${suggest(key, Object.keys(current.fields))}`)
      current = current.fields[key]!
      name = `${name}.${key}`
    }
    return empty ? optional(current) : current
  }

  const visit = (node: Expression, path: string): ExpressionType | null => {
    switch (node.type) {
      case 'literal': {
        const value = node.value
        if (value === null) return t.null
        return typeof value === 'string' ? t.text : typeof value === 'number' ? t.number : t.boolean
      }
      case 'path': {
        if (!Object.hasOwn(scope.names, node.root)) {
          const why = scope.unavailable && Object.hasOwn(scope.unavailable, node.root) ? scope.unavailable[node.root] : undefined
          if (why) return report('not-available', path, why)
          return report('unknown-name', path, `${node.root} is not a name available here${suggest(node.root, Object.keys(scope.names))}`)
        }
        return readFields(scope.names[node.root]!, node.keys, node.root, path)
      }
      case 'member': {
        const object = visit(node.object, join(path, 'object'))
        return object && readFields(object, node.keys, 'The value', path)
      }
      case 'unary': {
        const operand = visit(node.operand, join(path, 'operand'))
        if (!operand) return null
        const wanted = node.operator === '!' ? 'boolean' : 'number'
        if (mayBeEmpty(operand)) return report('empty', join(path, 'operand'), `${node.operator} needs a value, and this may be nothing; give a fallback with ??`)
        if (operand.kind !== wanted) return report('type', join(path, 'operand'), node.operator === '!' ? `! turns on/off values around, not ${describeType(operand)}` : `- makes a number negative, not ${describeType(operand)}`)
        return operand
      }
      case 'binary': {
        const left = visit(node.left, join(path, 'left'))
        const right = visit(node.right, join(path, 'right'))
        if (!left || !right) return null
        const op = node.operator
        if (op === '??') {
          if (!mayBeEmpty(left)) return report('type', join(path, 'left'), `The left side of ?? is never nothing (${describeType(left)}), so the fallback is never used`)
          const both = unify(required(left), right)
          if (!both) return report('type', join(path, 'right'), `The fallback must be ${describeType(required(left))} too, not ${describeType(right)}`)
          return both
        }
        if (op === '==' || op === '!=') {
          for (const [side, type] of [['left', left], ['right', right]] as const) {
            if (type.kind !== 'null' && !fits(type, { kinds: COMPARABLE, empty: true })) return report('type', join(path, side), `${op} compares text, numbers, dates or on/off values, not ${describeType(type)}`)
          }
          if (left.kind === 'null' && right.kind === 'null') return report('type', path, `${op} between two nothings is always ${op === '=='}`)
          if ((left.kind === 'null' && !mayBeEmpty(right)) || (right.kind === 'null' && !mayBeEmpty(left))) {
            const side = left.kind === 'null' ? 'right' : 'left'
            return report('type', join(path, side), `This is never nothing (${describeType(side === 'left' ? left : right)}), so ${op} null is always ${op === '!='}`)
          }
          if (left.kind !== 'null' && right.kind !== 'null' && !unify(required(left), required(right))) return report('type', path, `${op} compares values of one type, not ${describeType(left)} and ${describeType(right)}`)
          return t.boolean
        }
        for (const [side, type] of [['left', left], ['right', right]] as const) {
          if (mayBeEmpty(type)) return report('empty', join(path, side), `${op} needs a value, and this may be nothing; give a fallback with ??`)
        }
        if (op === '&&' || op === '||') {
          for (const [side, type] of [['left', left], ['right', right]] as const) {
            if (type.kind !== 'boolean') return report('type', join(path, side), `${op} joins on/off values, not ${describeType(type)}; compare it first, such as x != ''`)
          }
          return t.boolean
        }
        if (op === '<' || op === '<=' || op === '>' || op === '>=') {
          const kinds = [left.kind, right.kind].map(kind => kind === 'url' ? 'text' : kind)
          if (kinds[0] !== kinds[1] || !['number', 'text', 'date'].includes(kinds[0]!)) return report('type', path, `${op} compares two numbers, two texts or two dates, not ${describeType(left)} and ${describeType(right)}`)
          return t.boolean
        }
        if (op === '+') {
          if (left.kind === 'number' && right.kind === 'number') return t.number
          const textual = (type: ExpressionType) => type.kind === 'text' || type.kind === 'url'
          if (textual(left) && textual(right)) return t.text
          const other = textual(left) ? right : left
          return report('type', path, `+ adds two numbers or joins two texts, not ${describeType(left)} and ${describeType(right)}${textual(left) || textual(right) ? hint(other, ['text']) : ''}`)
        }
        for (const [side, type] of [['left', left], ['right', right]] as const) {
          if (type.kind !== 'number') return report('type', join(path, side), `${op} works on numbers, not ${describeType(type)}`)
        }
        if ((op === '/' || op === '%') && node.right.type === 'literal' && node.right.value === 0) return report('type', join(path, 'right'), 'Division by zero')
        return t.number
      }
      case 'conditional': {
        const test = visit(node.test, join(path, 'test'))
        const then = visit(node.then, join(path, 'then'))
        const otherwise = visit(node.else, join(path, 'else'))
        if (!test || !then || !otherwise) return null
        if (mayBeEmpty(test)) return report('empty', join(path, 'test'), 'The condition may be nothing; give a fallback with ?? or compare it')
        if (test.kind !== 'boolean') return report('type', join(path, 'test'), `A condition is on/off, not ${describeType(test)}; compare it first, such as x != ''`)
        const both = unify(then, otherwise)
        if (!both) return report('type', join(path, 'else'), `Both branches must give the same type: one gives ${describeType(then)}, the other ${describeType(otherwise)}`)
        return both
      }
      case 'call': {
        const fn = findFunction(node.name)
        if (!fn) return report('unknown-function', path, `${node.name} is not an approved function${suggest(node.name, FUNCTIONS.keys())}`)
        const args = node.args.map((arg, index) => visit(arg, join(path, `args.${index}`)))
        if (args.some(arg => !arg)) return null
        const out = fn.check(args.map((type, index) => ({ type: type!, node: node.args[index]! })), { translations: scope.translations })
        if ('problem' in out) return report(out.code ?? 'arguments', out.arg === undefined ? path : join(path, `args.${out.arg}`), out.problem)
        return out
      }
    }
  }

  const type = visit(read.expression, '')
  if (issues.length || !type) return { ok: false, issues }
  if (expected && !fits(type, expected)) {
    if (mayBeEmpty(type) && fits(required(type), expected)) {
      return { ok: false, issues: [{ code: 'empty', path: '', message: `This may be nothing, and ${describeExpected(expected)} is needed here; give a fallback with ??` }] }
    }
    return { ok: false, issues: [{ code: 'type', path: '', message: `${capital(describeExpected(expected))} is needed here, not ${describeType(type)}${hint(type, expected.kinds)}` }] }
  }
  return { ok: true, type }
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

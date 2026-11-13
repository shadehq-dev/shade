import { BINARY_OPERATORS, childrenOf, LIMITS, readExpression, type BinaryOperator, type Expression } from './ast.ts'
import { IDENTIFIER, KEYWORDS } from './names.ts'

/*
 * The `fx` formula bar's language: a small, JavaScript-like syntax that parses to the AST and prints back from it.
 * Only what the AST has: literals ('text' or "text", numbers, true, false, null), names and fields (`entry.title`),
 * the operators, a ternary, parentheses and calls to approved functions. No assignment, no brackets, no regular
 * expressions, no templates: nothing here is ever handed to JavaScript.
 *
 * Precedence, lowest first: `? :` (right to left), `??`, `||`, `&&`, `==` `!=`, `<` `<=` `>` `>=`, `+` `-`,
 * `*` `/` `%`, then `!` and `-` before a value, then calls and fields. Printing writes the fewest parentheses that
 * keep the tree, so `parseFormula(printFormula(e))` gives `e` back, and printing a parsed formula gives its canonical
 * text.
 */

/** Where a part of the formula is in its text: from `start` up to (not including) `end`. */
export interface Span {
  start: number
  end: number
}

/** Why a formula doesn't parse, and where. */
export interface SyntaxProblem extends Span {
  message: string
  /** The message's translation key (decision 0004 point 19), for the admin; absent for a message with a value in it. */
  key?: string
}

/**
 * A parsed formula: its expression, and the span of each part by its path in the expression (`''`, `left`,
 * `args.0`), so the checker's issues (which name a path) can be underlined in the text as typed.
 */
export type ParseResult
  = | { ok: true, expression: Expression, spans: Readonly<Record<string, Span>> }
    | { ok: false, problem: SyntaxProblem }

type Token
  = | { kind: 'number', value: number, start: number, end: number }
    | { kind: 'string', value: string, start: number, end: number }
    | { kind: 'name', value: string, start: number, end: number }
    | { kind: 'op', value: string, start: number, end: number }
    | { kind: 'end', value: '', start: number, end: number }

class FormulaSyntaxError extends Error {
  readonly start: number
  readonly end: number
  constructor(message: string, start: number, end: number) {
    super(message)
    this.start = start
    this.end = end
  }
}

const OPERATORS = ['??', '==', '!=', '<=', '>=', '&&', '||', '<', '>', '+', '-', '*', '/', '%', '!', '?', ':', '(', ')', ',', '.']
const NUMBER = /\d+(\.\d+)?([eE][+-]?\d+)?/y
const NAME = /[A-Za-z_][A-Za-z0-9_]*/y
const ESCAPES: Record<string, string> = { '\\': '\\', '\'': '\'', '"': '"', 'n': '\n', 't': '\t', 'r': '\r' }

function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  let at = 0
  while (at < source.length) {
    const char = source[at]!
    if (/\s/.test(char)) {
      at++
      continue
    }
    if (/\d/.test(char)) {
      NUMBER.lastIndex = at
      const match = NUMBER.exec(source)![0]
      const value = Number(match)
      if (!Number.isFinite(value)) throw new FormulaSyntaxError('This number is too large', at, at + match.length)
      tokens.push({ kind: 'number', value, start: at, end: at + match.length })
      at += match.length
      if (/[A-Za-z_]/.test(source[at] ?? '')) throw new FormulaSyntaxError('A number is followed by a space or an operator', at, at + 1)
      continue
    }
    if (/[A-Za-z_]/.test(char)) {
      NAME.lastIndex = at
      const match = NAME.exec(source)![0]
      if (!IDENTIFIER.test(match)) throw new FormulaSyntaxError('A name has at most 64 characters', at, at + match.length)
      tokens.push({ kind: 'name', value: match, start: at, end: at + match.length })
      at += match.length
      continue
    }
    if (char === '\'' || char === '"') {
      const start = at
      let value = ''
      at++
      for (;;) {
        if (at >= source.length) throw new FormulaSyntaxError('This text is not closed', start, source.length)
        const next = source[at]!
        if (next === char) break
        if (next === '\n') throw new FormulaSyntaxError('A text stays on one line (write \\n for a new line)', start, at)
        if (next === '\\') {
          const code = source[at + 1] ?? ''
          if (code === 'u' && /^[0-9a-fA-F]{4}$/.test(source.slice(at + 2, at + 6))) {
            value += String.fromCharCode(Number.parseInt(source.slice(at + 2, at + 6), 16))
            at += 6
            continue
          }
          if (!Object.hasOwn(ESCAPES, code)) throw new FormulaSyntaxError(`\\${code} is not an escape; use \\\\, \\', \\", \\n, \\t, \\r or \\uXXXX`, at, at + 2)
          value += ESCAPES[code]
          at += 2
          continue
        }
        value += next
        at++
      }
      at++
      tokens.push({ kind: 'string', value, start, end: at })
      continue
    }
    const op = OPERATORS.find(candidate => source.startsWith(candidate, at))
    if (op) {
      tokens.push({ kind: 'op', value: op, start: at, end: at + op.length })
      at += op.length
      continue
    }
    const advice: Record<string, string> = {
      '=': 'use == to compare',
      '&': 'use && for "and"',
      '|': 'use || for "or"',
      '[': 'read list items with first(…), last(…) or slice(…)',
      '`': 'write text between \' or "'
    }
    throw new FormulaSyntaxError(`Unexpected ${char}${Object.hasOwn(advice, char) ? `: ${advice[char]}` : ''}`, at, at + 1)
  }
  tokens.push({ kind: 'end', value: '', start: source.length, end: source.length })
  return tokens
}

/** Binary operators by precedence (higher binds tighter). The ternary is 1, prefix operators 9, calls and fields 10. */
const PRECEDENCE: Record<BinaryOperator, number> = {
  '??': 2,
  '||': 3,
  '&&': 4,
  '==': 5,
  '!=': 5,
  '<': 6,
  '<=': 6,
  '>': 6,
  '>=': 6,
  '+': 7,
  '-': 7,
  '*': 8,
  '/': 8,
  '%': 8
}
const TERNARY = 1
const MAX_NESTING = LIMITS.depth * 3 + 8
const PREFIX = 9
const POSTFIX = 10

/** Parses the `fx` bar's text to an expression, or says where and why it doesn't parse. */
export function parseFormula(source: string): ParseResult {
  if (typeof source !== 'string') return { ok: false, problem: { message: 'A formula is text', key: 'expressions.errors.formulaIsText', start: 0, end: 0 } }
  if (source.length > LIMITS.formula) return { ok: false, problem: { message: `A formula has at most ${LIMITS.formula} characters`, start: LIMITS.formula, end: source.length } }
  const spans = new WeakMap<Expression, Span>()
  let tokens: Token[]
  try {
    tokens = tokenize(source)
  } catch (error) {
    if (error instanceof FormulaSyntaxError) return { ok: false, problem: { message: error.message, start: error.start, end: error.end } }
    throw error
  }
  let index = 0
  let nesting = 0
  const peek = () => tokens[index]!
  const next = () => tokens[index++]!
  const isOp = (value: string) => peek().kind === 'op' && peek().value === value
  const expect = (value: string, what: string) => {
    const token = next()
    if (token.kind !== 'op' || token.value !== value) throw new FormulaSyntaxError(`Expected ${what}${describe(token)}`, token.start, Math.max(token.end, token.start + 1))
    return token
  }
  const describe = (token: Token) => token.kind === 'end' ? ' before the end' : `, not ${token.kind === 'string' ? 'a text' : token.kind === 'number' ? 'a number' : `"${token.value}"`}`
  const mark = <T extends Expression>(node: T, start: number, end: number): T => {
    spans.set(node, { start, end })
    return node
  }
  const spanOf = (node: Expression) => spans.get(node)!
  // Every level of nesting passes here, so a formula of 2,000 opening parentheses is refused, not a stack overflow.
  // A level of the AST takes up to three levels here (a parenthesis, an operator, a prefix); the AST's own depth limit
  // is checked after parsing.
  const deeper = (token: Token) => {
    if (++nesting > MAX_NESTING) throw new FormulaSyntaxError(`A formula may be nested at most ${LIMITS.depth} levels deep`, token.start, token.end)
  }

  const expression = (): Expression => {
    deeper(peek())
    const test = binary(TERNARY + 1)
    let out = test
    if (isOp('?')) {
      next()
      const then = expression()
      expect(':', ': and the value when the condition is false')
      const otherwise = expression()
      out = mark({ type: 'conditional', test, then, else: otherwise }, spanOf(test).start, spanOf(otherwise).end)
    }
    nesting--
    return out
  }

  const binary = (least: number): Expression => {
    let left = prefix()
    for (;;) {
      const token = peek()
      if (token.kind !== 'op' || !(BINARY_OPERATORS as readonly string[]).includes(token.value)) return left
      const operator = token.value as BinaryOperator
      const precedence = PRECEDENCE[operator]
      if (precedence < least) return left
      next()
      deeper(token)
      const right = binary(precedence + 1)
      nesting--
      left = mark({ type: 'binary', operator, left, right }, spanOf(left).start, spanOf(right).end)
    }
  }

  const prefix = (): Expression => {
    const token = peek()
    if (token.kind === 'op' && (token.value === '!' || token.value === '-')) {
      next()
      deeper(token)
      const operand = prefix()
      nesting--
      // A minus before a number is a negative number: one literal, as the AST writes it.
      if (token.value === '-' && operand.type === 'literal' && typeof operand.value === 'number') {
        return mark({ type: 'literal', value: operand.value === 0 ? 0 : -operand.value }, token.start, spanOf(operand).end)
      }
      return mark({ type: 'unary', operator: token.value, operand }, token.start, spanOf(operand).end)
    }
    return postfix()
  }

  const postfix = (): Expression => {
    const node = primary()
    if (!isOp('.')) return node
    const keys: string[] = []
    let end = spanOf(node).end
    while (isOp('.')) {
      next()
      const key = next()
      if (key.kind !== 'name') throw new FormulaSyntaxError(`Expected a field name after .${describe(key)}`, key.start, Math.max(key.end, key.start + 1))
      keys.push(key.value)
      end = key.end
    }
    if (node.type === 'literal') throw new FormulaSyntaxError('A literal has no fields', spanOf(node).start, end)
    if (node.type === 'path') return mark({ ...node, keys: [...node.keys, ...keys] }, spanOf(node).start, end)
    if (node.type === 'member') return mark({ ...node, keys: [...node.keys, ...keys] }, spanOf(node).start, end)
    return mark({ type: 'member', object: node, keys }, spanOf(node).start, end)
  }

  const primary = (): Expression => {
    const token = next()
    switch (token.kind) {
      case 'number': return mark({ type: 'literal', value: token.value }, token.start, token.end)
      case 'string': return mark({ type: 'literal', value: token.value }, token.start, token.end)
      case 'name': {
        if (KEYWORDS.has(token.value)) return mark({ type: 'literal', value: token.value === 'null' ? null : token.value === 'true' }, token.start, token.end)
        if (isOp('(')) {
          next()
          const args: Expression[] = []
          if (!isOp(')')) {
            for (;;) {
              args.push(expression())
              if (!isOp(',')) break
              next()
            }
          }
          const close = expect(')', ') to close the call')
          return mark({ type: 'call', name: token.value, args }, token.start, close.end)
        }
        return mark({ type: 'path', root: token.value, keys: [] }, token.start, token.end)
      }
      case 'op':
        if (token.value === '(') {
          const inner = expression()
          const close = expect(')', ') to close the parenthesis')
          // The parentheses belong to the part: its span includes them.
          spans.set(inner, { start: token.start, end: close.end })
          return inner
        }
        throw new FormulaSyntaxError(`Unexpected "${token.value}"`, token.start, token.end)
      case 'end':
        throw new FormulaSyntaxError(source.trim() ? 'The formula ends too early' : 'The formula is empty', token.start, token.end)
    }
  }

  let parsed: Expression
  try {
    parsed = expression()
    const rest = peek()
    if (rest.kind !== 'end') throw new FormulaSyntaxError(`Unexpected ${rest.kind === 'op' ? `"${rest.value}"` : rest.kind === 'name' ? rest.value : 'value'}: an operator or the end was expected`, rest.start, rest.end)
  } catch (error) {
    if (error instanceof FormulaSyntaxError) return { ok: false, problem: { message: error.message, start: error.start, end: error.end } }
    throw error
  }
  // The AST's own limits (parts, fields, arguments, text length), with the span of the part they concern.
  const read = readExpression(parsed)
  const byPath = pathSpans(parsed, node => spans.get(node) ?? { start: 0, end: source.length })
  if (!read.ok) {
    const issue = read.issues[0]!
    const span = closestSpan(byPath, issue.path) ?? { start: 0, end: source.length }
    return { ok: false, problem: { message: issue.message, ...span } }
  }
  return { ok: true, expression: read.expression, spans: byPath }
}

/** The span of `path`, or of the nearest part above it. */
export function closestSpan(spans: Readonly<Record<string, Span>>, path: string): Span | undefined {
  for (let at = path; ; at = at.includes('.') ? at.slice(0, at.lastIndexOf('.')) : '') {
    if (Object.hasOwn(spans, at)) return spans[at]
    if (!at) return undefined
  }
}

function pathSpans(expression: Expression, spanOf: (node: Expression) => Span): Record<string, Span> {
  const out: Record<string, Span> = {}
  const stack: { node: Expression, path: string }[] = [{ node: expression, path: '' }]
  while (stack.length) {
    const { node, path } = stack.pop()!
    out[path] = spanOf(node)
    for (const [key, child] of childrenOf(node)) stack.push({ node: child, path: path ? `${path}.${key}` : key })
  }
  return out
}

// Printing.

/** A text literal as the formula bar writes it: single quotes, with escapes for what can't stand as it is. */
export function quote(text: string): string {
  let out = '\''
  for (const char of text) {
    if (char === '\\') out += '\\\\'
    else if (char === '\'') out += '\\\''
    else if (char === '\n') out += '\\n'
    else if (char === '\t') out += '\\t'
    else if (char === '\r') out += '\\r'
    else if (char < ' ' || char === '\u2028' || char === '\u2029' || char === '\u007f') out += `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
    else out += char
  }
  return `${out}'`
}

/**
 * Prints an expression as the formula bar shows it, with the span of each part by its path. The expression is
 * checked first (`readExpression`); a malformed one throws a TypeError, since only stored, checked expressions are
 * printed.
 */
export function formatFormula(expression: Expression): { text: string, spans: Record<string, Span> } {
  const read = readExpression(expression)
  if (!read.ok) throw new TypeError(`Not an expression: ${read.issues[0]!.message}`)
  const spans: Record<string, Span> = {}
  let text = ''
  const write = (part: string) => {
    text += part
  }
  const join = (path: string, key: string) => path ? `${path}.${key}` : key

  const print = (node: Expression, least: number, path: string): void => {
    const start = text.length
    const own = precedenceOf(node)
    const wrap = own < least
    if (wrap) write('(')
    switch (node.type) {
      case 'literal': {
        const value = node.value
        write(typeof value === 'string' ? quote(value) : String(value))
        break
      }
      case 'path':
        write([node.root, ...node.keys].join('.'))
        break
      case 'member':
        print(node.object, POSTFIX, join(path, 'object'))
        write(`.${node.keys.join('.')}`)
        break
      case 'unary': {
        write(node.operator)
        // `-(-x)` rather than `--x`, which reads as a decrement.
        const negative = (child: Expression) => (child.type === 'unary' && child.operator === '-') || (child.type === 'literal' && typeof child.value === 'number' && child.value < 0)
        print(node.operand, node.operator === '-' && negative(node.operand) ? POSTFIX + 1 : PREFIX, join(path, 'operand'))
        break
      }
      case 'binary': {
        const precedence = PRECEDENCE[node.operator]
        print(node.left, precedence, join(path, 'left'))
        write(` ${node.operator} `)
        print(node.right, precedence + 1, join(path, 'right'))
        break
      }
      case 'conditional':
        print(node.test, TERNARY + 1, join(path, 'test'))
        write(' ? ')
        // A ternary in the middle reads better in parentheses; it parses the same.
        print(node.then, TERNARY + 1, join(path, 'then'))
        write(' : ')
        print(node.else, TERNARY, join(path, 'else'))
        break
      case 'call':
        write(`${node.name}(`)
        node.args.forEach((arg, index) => {
          if (index) write(', ')
          print(arg, 0, join(path, `args.${index}`))
        })
        write(')')
        break
    }
    if (wrap) write(')')
    spans[path] = { start, end: text.length }
  }
  print(read.expression, 0, '')
  return { text, spans }
}

/** Prints an expression as the formula bar shows it (see `formatFormula`). */
export const printFormula = (expression: Expression): string => formatFormula(expression).text

function precedenceOf(node: Expression): number {
  switch (node.type) {
    case 'conditional': return TERNARY
    case 'binary': return PRECEDENCE[node.operator]
    case 'unary': return PREFIX
    case 'literal': return typeof node.value === 'number' && node.value < 0 ? PREFIX : POSTFIX
    default: return POSTFIX
  }
}

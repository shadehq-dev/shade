import { describe, expect, it } from 'vitest'
import { binary, call, lit, path, type Expression } from '../src/ast.ts'
import { closestSpan, formatFormula, parseFormula, printFormula, quote } from '../src/formula.ts'
import { randomExpression, seeded } from './testing/helpers.ts'

const parse = (source: string): Expression => {
  const result = parseFormula(source)
  if (!result.ok) throw new Error(`${source}: ${result.problem.message}`)
  return result.expression
}
const problem = (source: string) => {
  const result = parseFormula(source)
  return result.ok ? null : result.problem
}

describe('parseFormula', () => {
  it('reads literals, names and fields', () => {
    expect(parse('\'Hello\'')).toEqual(lit('Hello'))
    expect(parse('"Hello"')).toEqual(lit('Hello'))
    expect(parse('\'it\\\'s \\"x\\" \\\\ \\n\\t\\r \\u00e9\'')).toEqual(lit('it\'s "x" \\ \n\t\r é'))
    expect(parse('12')).toEqual(lit(12))
    expect(parse('1.25')).toEqual(lit(1.25))
    expect(parse('2e3')).toEqual(lit(2000))
    expect(parse('1e+21')).toEqual(lit(1e21))
    expect(parse('-5')).toEqual(lit(-5))
    expect(parse('- 5')).toEqual(lit(-5))
    expect(parse('-0')).toEqual(lit(0))
    expect(parse('true')).toEqual(lit(true))
    expect(parse('false')).toEqual(lit(false))
    expect(parse('null')).toEqual(lit(null))
    expect(parse('entry')).toEqual(path('entry'))
    expect(parse('entry.title')).toEqual(path('entry', 'title'))
    expect(parse('visitor.address.city')).toEqual(path('visitor', 'address', 'city'))
    expect(parse('entry.null')).toEqual(path('entry', 'null'))
    expect(parse('(entry).title')).toEqual(path('entry', 'title'))
  })

  it('reads every operator', () => {
    for (const operator of ['==', '!=', '<', '<=', '>', '>=', '&&', '||', '??', '+', '-', '*', '/', '%'] as const) {
      expect(parse(`a ${operator} b`), operator).toEqual(binary(operator, path('a'), path('b')))
    }
    expect(parse('!a')).toEqual({ type: 'unary', operator: '!', operand: path('a') })
    expect(parse('-a.b')).toEqual({ type: 'unary', operator: '-', operand: path('a', 'b') })
    expect(parse('a ? b : c')).toEqual({ type: 'conditional', test: path('a'), then: path('b'), else: path('c') })
  })

  it('binds by precedence, left to right, and the ternary right to left', () => {
    expect(parse('a + b * c')).toEqual(binary('+', path('a'), binary('*', path('b'), path('c'))))
    expect(parse('(a + b) * c')).toEqual(binary('*', binary('+', path('a'), path('b')), path('c')))
    expect(parse('a - b - c')).toEqual(binary('-', binary('-', path('a'), path('b')), path('c')))
    expect(parse('a || b && c')).toEqual(binary('||', path('a'), binary('&&', path('b'), path('c'))))
    expect(parse('a ?? b || c')).toEqual(binary('??', path('a'), binary('||', path('b'), path('c'))))
    expect(parse('a == b < c')).toEqual(binary('==', path('a'), binary('<', path('b'), path('c'))))
    expect(parse('!a && b')).toEqual(binary('&&', { type: 'unary', operator: '!', operand: path('a') }, path('b')))
    expect(parse('-a * b')).toEqual(binary('*', { type: 'unary', operator: '-', operand: path('a') }, path('b')))
    expect(parse('a ? b : c ? d : e')).toEqual({ type: 'conditional', test: path('a'), then: path('b'), else: { type: 'conditional', test: path('c'), then: path('d'), else: path('e') } })
    expect(parse('a ?? b ? c : d')).toEqual({ type: 'conditional', test: binary('??', path('a'), path('b')), then: path('c'), else: path('d') })
    expect(parse('2 - -3')).toEqual(binary('-', lit(2), lit(-3)))
  })

  it('reads calls and fields of what a call gives', () => {
    expect(parse('formatDate(entry.date, \'long\')')).toEqual(call('formatDate', path('entry', 'date'), lit('long')))
    expect(parse('isEmpty()')).toEqual(call('isEmpty'))
    expect(parse('first(entry.items).name.first')).toEqual({ type: 'member', object: call('first', path('entry', 'items')), keys: ['name', 'first'] })
    expect(parse('(a ? b : c).name')).toEqual({ type: 'member', object: { type: 'conditional', test: path('a'), then: path('b'), else: path('c') }, keys: ['name'] })
    expect(parse('max(1, min(2, 3))')).toEqual(call('max', lit(1), call('min', lit(2), lit(3))))
  })

  it('says where and why a formula does not parse', () => {
    expect(problem('entry.title = 1')).toMatchObject({ message: expect.stringMatching(/use == to compare/), start: 12, end: 13 })
    expect(problem('a & b')).toMatchObject({ message: expect.stringMatching(/&&/) })
    expect(problem('a | b')).toMatchObject({ message: expect.stringMatching(/\|\|/) })
    expect(problem('entry.items[0]')).toMatchObject({ message: expect.stringMatching(/first/), start: 11 })
    expect(problem('`x`')).toMatchObject({ message: expect.stringMatching(/between ' or "/) })
    expect(problem('\'open')).toMatchObject({ message: 'This text is not closed', start: 0, end: 5 })
    expect(problem('\'a\nb\'')).toMatchObject({ message: expect.stringMatching(/one line/) })
    expect(problem('\'\\x41\'')).toMatchObject({ message: expect.stringMatching(/not an escape/) })
    expect(problem('a b')).toMatchObject({ message: expect.stringMatching(/an operator or the end/), start: 2, end: 3 })
    expect(problem('(a')).toMatchObject({ message: expect.stringMatching(/\) to close the parenthesis/) })
    expect(problem('f(a')).toMatchObject({ message: expect.stringMatching(/\) to close the call/) })
    expect(problem('a ? b')).toMatchObject({ message: expect.stringMatching(/^Expected :/) })
    expect(problem('a +')).toMatchObject({ message: 'The formula ends too early' })
    expect(problem('  ')).toMatchObject({ message: 'The formula is empty' })
    expect(problem('entry.')).toMatchObject({ message: expect.stringMatching(/field name after/) })
    expect(problem('3.x')).toMatchObject({ message: expect.stringMatching(/literal has no fields/) })
    expect(problem('3x')).toMatchObject({ message: expect.stringMatching(/followed by a space/) })
    expect(problem('1e999')).toMatchObject({ message: expect.stringMatching(/too large/) })
    expect(problem('a => b')).not.toBeNull()
    expect(problem('a; b')).not.toBeNull()
    expect(problem('new Function(1)')).not.toBeNull()
    expect(problem('entry.constructor')).toMatchObject({ message: expect.stringMatching(/reserved/), start: 0, end: 17 })
    expect(problem('__proto__')).toMatchObject({ message: expect.stringMatching(/reserved/) })
    expect(problem(42 as unknown as string)).toMatchObject({ message: 'A formula is text' })
  })

  it('refuses formulas past the limits, also ones that would overflow a recursive parser', () => {
    expect(problem('a'.repeat(65))).toMatchObject({ message: expect.stringMatching(/64 characters/) })
    expect(problem(`'${'x'.repeat(1001)}'`)).toMatchObject({ message: expect.stringMatching(/1000 characters/) })
    expect(problem(`'${'x'.repeat(2000)}'`)).toMatchObject({ message: expect.stringMatching(/2000 characters/) })
    expect(problem('('.repeat(1990) + 'a' + ')'.repeat(9))).toMatchObject({ message: expect.stringMatching(/nested at most/) })
    expect(problem('!'.repeat(1999) + 'a')).toMatchObject({ message: expect.stringMatching(/nested at most/) })
    expect(problem('-'.repeat(1999) + 'a')).toMatchObject({ message: expect.stringMatching(/nested at most/) })
    const wide = (levels: number): string => levels ? `max(${Array.from({ length: 8 }, () => wide(levels - 1)).join(', ')})` : '1'
    expect(problem(wide(2))).toBeNull()
    expect(problem(wide(3))).toMatchObject({ message: expect.stringMatching(/at most 256 parts/) })
  })

  it('gives the span of every part, parentheses included', () => {
    const result = parseFormula('upper(entry.title) + (\'!\')')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.spans).toEqual({
      '': { start: 0, end: 26 },
      'left': { start: 0, end: 18 },
      'left.args.0': { start: 6, end: 17 },
      'right': { start: 21, end: 26 }
    })
    expect(closestSpan(result.spans, 'left.args.0.whatever')).toEqual({ start: 6, end: 17 })
  })
})

describe('printFormula', () => {
  it('writes the fewest parentheses that keep the tree', () => {
    const cases: [string, string][] = [
      ['a+b*c', 'a + b * c'],
      ['(a + b) * c', '(a + b) * c'],
      ['a - (b - c)', 'a - (b - c)'],
      ['(a - b) - c', 'a - b - c'],
      ['!(a && b)', '!(a && b)'],
      ['-(-a)', '-(-a)'],
      ['- -a', '-(-a)'],
      ['!-5', '!-5'],
      ['-5 * 2', '-5 * 2'],
      ['2 - -3', '2 - -3'],
      ['a ? (b ? c : d) : e', 'a ? (b ? c : d) : e'],
      ['a ? b ? c : d : e', 'a ? (b ? c : d) : e'],
      ['(a ? b : c) ? d : e', '(a ? b : c) ? d : e'],
      ['a ? b : c ? d : e', 'a ? b : c ? d : e'],
      ['(a ? b : c).x', '(a ? b : c).x'],
      ['first( xs ).name', 'first(xs).name'],
      ['f(a ? b : c, d)', 'f(a ? b : c, d)'],
      ['"it\'s"', '\'it\\\'s\''],
      ['1e21', '1e+21'],
      ['0.1', '0.1'],
      ['a ?? (b ?? c)', 'a ?? (b ?? c)'],
      ['(a ?? b) ?? c', 'a ?? b ?? c']
    ]
    for (const [source, printed] of cases) {
      expect(printFormula(parse(source)), source).toBe(printed)
      expect(parse(printed), printed).toEqual(parse(source))
    }
  })

  it('escapes what can\'t stand in a text as it is', () => {
    expect(quote('a\u0000b\u2028c\u007f')).toBe('\'a\\u0000b\\u2028c\\u007f\'')
    expect(parse(quote('a\u0000b\u2028c'))).toEqual(lit('a\u0000b\u2028c'))
  })

  it('gives the span of every part of what it prints', () => {
    const { text, spans } = formatFormula(binary('*', binary('+', path('a'), lit(1)), call('abs', path('b'))))
    expect(text).toBe('(a + 1) * abs(b)')
    expect(text.slice(spans.left!.start, spans.left!.end)).toBe('(a + 1)')
    expect(text.slice(spans['right.args.0']!.start, spans['right.args.0']!.end)).toBe('b')
  })

  it('refuses to print what is not an expression', () => {
    expect(() => printFormula({ type: 'path', root: 'constructor', keys: [] })).toThrow(TypeError)
  })

  it('round-trips: parsing what it prints gives the same tree, for a thousand random expressions', () => {
    const random = seeded(61)
    for (let index = 0; index < 1000; index++) {
      const expression = randomExpression(random, 5)
      const printed = printFormula(expression)
      const reparsed = parseFormula(printed)
      expect(reparsed.ok ? reparsed.expression : reparsed.problem, printed).toEqual(expression)
      expect(printFormula(parse(printed))).toBe(printed)
    }
  })
})

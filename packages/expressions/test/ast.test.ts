import { describe, expect, it } from 'vitest'
import { binary, call, expressionParts, isExpression, LIMITS, lit, MAX_JSON_DEPTH, path, readExpression, type Expression } from '../src/ast.ts'
import { FORBIDDEN_NAMES, nameProblem } from '../src/names.ts'

const codes = (input: unknown) => {
  const result = readExpression(input)
  return result.ok ? [] : result.issues.map(issue => `${issue.code}@${issue.path}`)
}

describe('readExpression', () => {
  it('accepts every node type in its canonical form', () => {
    const all: Expression = {
      type: 'conditional',
      test: binary('&&', { type: 'unary', operator: '!', operand: path('state', 'open') }, binary('<', lit(-1), path('item', 'price'))),
      then: { type: 'member', object: call('first', path('entry', 'items')), keys: ['name'] },
      else: binary('??', lit(null), lit('nothing'))
    }
    expect(readExpression(all)).toEqual({ ok: true, expression: all })
    expect(isExpression(path('entry'))).toBe(true)
    expect(expressionParts(all).map(part => part.path)).toEqual(['', 'test', 'test.left', 'test.left.operand', 'test.right', 'test.right.left', 'test.right.right', 'then', 'then.object', 'then.object.args.0', 'else', 'else.left', 'else.right'])
  })

  it('refuses what is not an expression, pointing at the part', () => {
    expect(codes(null)).toEqual(['structure@'])
    expect(codes('entry.title')).toEqual(['structure@'])
    expect(codes([])).toEqual(['structure@'])
    expect(codes({ type: 'script', code: 'alert(1)' })).toEqual(['structure@type'])
    expect(codes({ type: 'literal' })).toEqual(['structure@value'])
    expect(codes({ type: 'literal', value: 1, extra: true })).toEqual(['structure@extra'])
    expect(codes({ type: 'literal', value: {} })).toEqual(['structure@value'])
    expect(codes({ type: 'literal', value: [] })).toEqual(['structure@value'])
    expect(codes({ type: 'literal', value: Number.NaN })).toEqual(['structure@value'])
    expect(codes({ type: 'literal', value: Infinity })).toEqual(['structure@value'])
    expect(codes({ type: 'binary', operator: '===', left: lit(1), right: lit(1) })).toEqual(['structure@operator'])
    expect(codes({ type: 'binary', operator: '=', left: path('state', 'x'), right: lit(1) })).toEqual(['structure@operator'])
    expect(codes({ type: 'unary', operator: 'typeof', operand: lit(1) })).toEqual(['structure@operator'])
    expect(codes({ type: 'call', name: 'lower', args: [{ type: 'literal', value: undefined }] })).toEqual(['structure@args.0.value'])
    expect(codes({ type: 'call', name: 'lower', args: 'x' })).toEqual(['structure@args'])
    expect(codes({ type: 'path', root: 'entry', keys: 'title' })).toEqual(['structure@keys'])
  })

  it('refuses a class instance or an object with another prototype as a node', () => {
    class Node { type = 'literal'; value = 1 }
    expect(codes(new Node())).toEqual(['structure@'])
    expect(codes(Object.create({ type: 'literal', value: 1 }))).toEqual(['structure@'])
    expect(codes(Object.assign(Object.create(null), { type: 'literal', value: 1 }))).toEqual([])
  })

  it('refuses names that reach a prototype, everywhere a name stands', () => {
    for (const name of ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty', '__defineGetter__', 'valueOf']) {
      expect(codes(path(name)), name).toEqual(['structure@root'])
      expect(codes(path('entry', name)), name).toEqual(['structure@keys.0'])
      expect(codes(call(name)), name).toEqual(['structure@name'])
      expect(codes({ type: 'member', object: call('first', path('entry', 'items')), keys: [name] }), name).toEqual(['structure@keys.0'])
    }
    expect(FORBIDDEN_NAMES.has('__proto__')).toBe(true)
    expect(codes(JSON.parse('{"type":"literal","value":1,"__proto__":{"polluted":true}}'))).toEqual(['structure@__proto__'])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('refuses names that are not plain identifiers and words of the language as roots', () => {
    expect(codes(path('entry', 'a-b'))).toEqual(['structure@keys.0'])
    expect(codes(path('entry', '0'))).toEqual(['structure@keys.0'])
    expect(codes(path('entry', 'x'.repeat(65)))).toEqual(['structure@keys.0'])
    expect(codes(path('entry', 'title()'))).toEqual(['structure@keys.0'])
    expect(codes(path('true'))).toEqual(['structure@root'])
    expect(codes(path('null', 'x'))).toEqual(['structure@root'])
    expect(codes(call('alert(1)//'))).toEqual(['structure@name'])
    expect(nameProblem('entry', 'root')).toBeNull()
  })

  it('keeps one tree per expression: negative numbers are literals, a name\'s fields are a path', () => {
    expect(codes({ type: 'unary', operator: '-', operand: lit(5) })).toEqual(['structure@operand'])
    expect(codes({ type: 'unary', operator: '-', operand: path('item', 'price') })).toEqual([])
    expect(codes(lit(-0))).toEqual(['structure@value'])
    expect(codes({ type: 'member', object: path('entry'), keys: ['title'] })).toEqual(['structure@object'])
    expect(codes({ type: 'member', object: { type: 'member', object: call('first', path('xs')), keys: ['a'] }, keys: ['b'] })).toEqual(['structure@object'])
    expect(codes({ type: 'member', object: lit('x'), keys: ['length'] })).toEqual(['structure@object'])
    expect(codes({ type: 'member', object: call('first', path('xs')), keys: [] })).toEqual(['structure@keys'])
  })

  it('refuses expressions past the limits', () => {
    expect(codes(lit('x'.repeat(LIMITS.text)))).toEqual([])
    expect(codes(lit('x'.repeat(LIMITS.text + 1)))).toEqual(['too-large@value'])
    expect(codes(path('entry', ...Array.from({ length: LIMITS.keys + 1 }, (_, index) => `k${index}`)))).toEqual(['too-large@keys'])
    expect(codes(call('min', ...Array.from({ length: LIMITS.args + 1 }, () => lit(1))))).toEqual(['too-large@args'])
    const balanced = (levels: number): Expression => levels ? binary('+', balanced(levels - 1), balanced(levels - 1)) : lit(1)
    expect(codes(balanced(7))).toEqual([]) // 255 parts
    expect(codes(balanced(8))).toEqual(['too-large@']) // 511 parts
    let deep: Expression = lit(1)
    for (let index = 0; index <= LIMITS.depth; index++) deep = { type: 'unary', operator: '!', operand: deep }
    expect(codes(deep)[0]).toMatch(/^too-large@/)
  })

  it('refuses an input nested deeper than the stack without overflowing it', () => {
    let deep: unknown = lit(1)
    for (let index = 0; index < 100_000; index++) deep = { type: 'unary', operator: '!', operand: deep }
    expect(codes(deep)[0]).toMatch(/^too-large@/)
    expect(MAX_JSON_DEPTH).toBeGreaterThan(LIMITS.depth * 2)
  })
})

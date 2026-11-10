import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { expressionParts, readExpression, type Expression } from '../../src/ast.ts'
import { checkExpression } from '../../src/check.ts'
import { compileExpression, compileTemplate } from '../../src/compile.ts'
import { ExpressionError } from '../../src/errors.ts'
import { evaluate } from '../../src/evaluate.ts'
import { parseFormula, printFormula } from '../../src/formula.ts'
import { FORBIDDEN_NAMES } from '../../src/names.ts'
import { createRuntime } from '../../src/runtime.ts'
import { pick, randomExpression, seeded } from '../testing/helpers.ts'
import { t } from '../../src/types.ts'

/*
 * The package's promise (decision 0014): no input reaches `eval`, `new Function` or a prototype. Proven three ways:
 * the source never names them, a fuzz run with them replaced by traps never calls them, and data that would hand over
 * a prototype or a function (proxies recording every key read, objects with prototypes, getters) is never read
 * beyond its own plain fields.
 */

const SOURCE = new URL('../../src/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

describe('the source', () => {
  it('never evaluates text as code, builds a function from text, or reaches a constructor', () => {
    const files = readdirSync(SOURCE).filter(file => file.endsWith('.ts') && !file.endsWith('.test.ts') && file !== 'test-helpers.ts')
    expect(files).toContain('evaluate.ts')
    for (const file of files) {
      const source = readFileSync(join(SOURCE, file), 'utf8')
      // Framework-free and dependency-free: it imports only its own files.
      for (const [, from] of source.matchAll(/from '([^']+)'/g)) expect(from, `${file} imports ${from}`).toMatch(/^\.\//)
      // Comments and string literals may name what the code never does.
      const code = source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/'(?:[^'\\\n]|\\.)*'/g, '\'\'')
        .replace(/`(?:[^`\\]|\\.)*`/g, '``')
      for (const forbidden of [/\beval\s*\(/, /\bFunction\s*\(/, /new\s+Function\b/, /\.constructor\b/, /\bimport\s*\(/, /\brequire\s*\(/, /\bwith\s*\(/, /setTimeout|setInterval/, /\bReflect\./, /__proto__\s*[=:]/, /\bsetPrototypeOf\b/, /\bdefineProperty\b/]) {
        expect(forbidden.test(code), `${file}: ${forbidden}`).toBe(false)
      }
    }
  })
})

describe('a fuzz run', () => {
  const calls: string[] = []
  const original = { eval: globalThis.eval, Function: globalThis.Function }
  beforeEach(() => {
    calls.length = 0
    // Traps in place of eval and the Function constructor: any call is recorded and refused.
    globalThis.eval = ((source: string) => {
      calls.push(`eval(${String(source).slice(0, 40)})`)
      throw new Error('eval reached')
    }) as typeof eval
    globalThis.Function = new Proxy(original.Function, {
      apply: (_target, _this, args: unknown[]) => {
        calls.push(`Function(${args.join(',').slice(0, 40)})`)
        throw new Error('Function reached')
      },
      construct: (_target, args: unknown[]) => {
        calls.push(`new Function(${args.join(',').slice(0, 40)})`)
        throw new Error('Function reached')
      }
    })
  })
  afterEach(() => {
    globalThis.eval = original.eval
    globalThis.Function = original.Function
  })

  /** Keys read from the trap objects below: none may be a prototype's member. */
  const read: string[] = []
  const trap = <T extends object>(target: T): T => new Proxy(target, {
    get: (object, key, receiver) => {
      if (typeof key === 'string') read.push(key)
      return Reflect.get(object, key, receiver) as unknown
    }
  })

  const runtime = createRuntime({ locale: 'nl', translations: { hi: 'Hoi' } })
  const values = () => ({
    entry: trap({ title: 'T', count: 2, tags: trap(['a', 'b']), nested: trap({ deeper: trap({ x: 1 }) }), subtitle: null }),
    site: trap(Object.create({ inherited: () => 'called' }) as object),
    visitor: trap({ name: 'V', fn: () => 'called', date: new Date(0) }),
    props: trap({ title: 'P' }),
    state: trap({ open: true }),
    item: trap({ price: 3 }),
    product: trap({ name: 'N' }),
    position: 1,
    event: trap({ value: 'v' }),
    _x: 0
  })
  const scope = { names: { entry: t.object({ title: t.text, count: t.number, tags: t.list(t.text) }), state: t.object({ open: t.boolean }) }, translations: new Set(['hi']) }

  /**
   * Every value an expression gives is plain data: text, a number, on/off, null, a list or a record, never a function,
   * a class instance or a Date. (What a list or a record holds is checked when it is read, as values.ts says.)
   */
  const isPlain = (value: unknown): boolean => {
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value) || Array.isArray(value)) return true
    if (typeof value !== 'object') return false
    const proto = Object.getPrototypeOf(value) as unknown
    return proto === Object.prototype || proto === null
  }

  const prototypes = () => [Object.prototype, Array.prototype, String.prototype, Function.prototype].map(proto => Object.getOwnPropertyNames(proto).sort().join())
  const before = prototypes()

  const exercise = (expression: unknown) => {
    // Only ExpressionError may come out of the package; a TypeError or anything else is a bug.
    const guard = (run: () => unknown) => {
      try {
        return run()
      } catch (error) {
        if (!(error instanceof ExpressionError)) throw error
        return undefined
      }
    }
    readExpression(expression)
    checkExpression(expression, scope)
    const value = guard(() => evaluate(expression, values(), runtime))
    if (value !== undefined) expect(isPlain(value), JSON.stringify(expression)).toBe(true)
    // Whatever it gives, where a URL goes it is a URL on the allow-list or refused.
    const url = guard(() => runtime.url(value))
    if (typeof url === 'string') expect(url).toMatch(/^(https?:\/\/[^/?#\s]|mailto:|tel:|\/(?![/\\])|#|\?|\.\.?\/)/i)
    guard(() => compileTemplate(expression, 'vue', { kind: 'attribute', name: 'href' }))
    const code = guard(() => compileExpression(expression))
    if (typeof code === 'string') {
      expect(code).not.toMatch(/["`{}<>\n\r\u2028\u2029]/)
      // The compiled code, run as a template runs it, under the same traps: it reaches neither eval, Function nor a
      // prototype, and means what the interpreter means.
      const data = values()
      const compiled = outcome(() => runCompiled(code, expression as Expression, data))
      const interpreted = outcome(() => evaluate(expression, data, runtime))
      expect(compiled, code).toEqual(interpreted)
      compiledCount++
    }
    if (readExpression(expression).ok) printFormula(expression as never)
  }

  /** The compiled code as a template runs it: one expression with the runtime and every root it reads in scope. */
  const runCompiled = (code: string, expression: Expression, scope: Record<string, unknown>) => {
    const roots = new Set([...Object.keys(scope), ...expressionParts(expression).flatMap(({ node }) => node.type === 'path' ? [node.root] : [])])
    // Built with the real Function before it runs: only running it happens under the traps.
    const fn = new original.Function('fx_', ...roots, `return (${code})`) as (...args: unknown[]) => unknown
    return fn(runtime, ...[...roots].map(root => scope[root]))
  }
  const outcome = (run: () => unknown) => {
    try {
      return { value: run() }
    } catch (error) {
      if (error instanceof ExpressionError) return { error: error.code, message: error.message }
      throw error
    }
  }
  let compiledCount = 0

  it('never reaches eval, the Function constructor or a prototype, from random formulas', () => {
    const random = seeded(61)
    const tokens = ['entry', 'state', 'visitor', 'site', '.', 'title', 'constructor', '__proto__', 'prototype', 'toString', 'valueOf', 'eval', 'Function', 'this', 'globalThis', 'window', '(', ')', ',', '[', ']', '\'', '"', '`', '${', '\\', '?', ':', '??', '&&', '||', '!', '-', '+', '*', '/', '%', '==', '!=', '<', '>=', '=', ';', '=>', '{', '}', '1', '0', '1e999', '-0', 'null', 'true', 'upper', 'join', 'first', 'translate', 'replace', 'formatDate', 'tags', 'nested', 'deeper', 'fn', 'inherited', 'date', ' ', '\u2028', 'x'.repeat(70)]
    let parsedCount = 0
    for (let index = 0; index < 5000; index++) {
      // Half are token soup; half are valid formulas with a hostile token spliced in somewhere.
      let source = Array.from({ length: 1 + Math.floor(random() * 12) }, () => pick(random, tokens)).join(random() < 0.5 ? '' : ' ')
      if (index % 2) {
        const valid = printFormula(randomExpression(random, 4))
        const at = Math.floor(random() * (valid.length + 1))
        source = random() < 0.3 ? valid : `${valid.slice(0, at)}${pick(random, tokens)}${valid.slice(at)}`
      }
      const parsed = parseFormula(source)
      if (parsed.ok) {
        parsedCount++
        exercise(parsed.expression)
      }
    }
    expect(parsedCount).toBeGreaterThan(1000)
    expect(compiledCount).toBeGreaterThan(500)
    expect(calls).toEqual([])
    expect(read.filter(key => FORBIDDEN_NAMES.has(key))).toEqual([])
    expect(prototypes()).toEqual(before)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('never reaches eval, the Function constructor or a prototype, from random trees and random JSON', () => {
    const random = seeded(2026)
    for (let index = 0; index < 2000; index++) exercise(randomExpression(random, 6))
    const names = ['type', 'value', 'root', 'keys', 'object', 'operator', 'operand', 'left', 'right', 'test', 'then', 'else', 'name', 'args', '__proto__', 'constructor', 'prototype']
    const kinds = ['literal', 'path', 'member', 'unary', 'binary', 'conditional', 'call', 'code', 'eval']
    const json = (depth: number): string => {
      const roll = random()
      if (depth <= 0 || roll < 0.2) return JSON.stringify(pick(random, ['entry', 'constructor', '__proto__', 'title', '!', '+', '??', 'upper', 1, -0, 1e308, null, true]))
      if (roll < 0.35) return `[${Array.from({ length: Math.floor(random() * 3) }, () => json(depth - 1)).join(',')}]`
      const keys = Array.from({ length: 1 + Math.floor(random() * 4) }, () => pick(random, names))
      return `{"type":${JSON.stringify(pick(random, kinds))}${keys.map(key => `,${JSON.stringify(key)}:${json(depth - 1)}`).join('')}}`
    }
    for (let index = 0; index < 3000; index++) exercise(JSON.parse(json(5)) as unknown)
    expect(calls).toEqual([])
    expect(read.filter(key => FORBIDDEN_NAMES.has(key))).toEqual([])
    expect(prototypes()).toEqual(before)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('the traps work: they would have caught a call', () => {
    expect(() => globalThis.eval('1')).toThrow('eval reached')
    expect(() => new globalThis.Function('return 1')).toThrow('Function reached')
    expect(calls).toHaveLength(2)
  })
})

import { describe, expect, it } from 'vitest'
import { compileExpression, compileTemplate, jsString, type CompileOptions } from '../src/compile.ts'
import { ExpressionError } from '../src/errors.ts'
import { evaluate, type ScopeValues } from '../src/evaluate.ts'
import { parseFormula } from '../src/formula.ts'
import { createRuntime, type Runtime } from '../src/runtime.ts'
import { randomExpression, seeded } from './testing/helpers.ts'

const parse = (formula: string) => {
  const parsed = parseFormula(formula)
  if (!parsed.ok) throw new Error(`${formula}: ${parsed.problem.message}`)
  return parsed.expression
}

const runtime = createRuntime({ locale: 'nl-NL', translations: { hi: 'Hallo' } })
const values: ScopeValues = {
  entry: { title: 'Hello', count: 7, tags: ['a', 'b'], subtitle: null, published: '2026-10-18', products: [{ name: 'Lamp' }] },
  state: { open: true, query: 'x' },
  product: { name: 'Chair', price: 12.5 },
  position: 1
}

/**
 * Runs compiled code the way a template does: as an expression with the runtime and the roots in scope. Only this
 * test turns code into a function, to prove the compiled code means what the interpreter does.
 */
function runCompiled(code: string, scope: ScopeValues = values, fx: Runtime = runtime, options: CompileOptions = {}): unknown {
  const names = Object.keys(scope).map(name => options.names?.[name] ?? name)
  const fn = new Function(options.runtime ?? 'fx_', ...names, `return (${code})`) as (...args: unknown[]) => unknown
  return fn(fx, ...Object.values(scope))
}

const outcome = (run: () => unknown) => {
  try {
    return { value: run() }
  } catch (error) {
    if (error instanceof ExpressionError) return { error: error.code, message: error.message }
    throw error
  }
}

describe('compileExpression', () => {
  it('writes runtime calls for reads, operators and functions, and native short-circuits', () => {
    expect(compileExpression(parse('entry.title'))).toBe('fx_.path(\'entry\', entry, \'title\')')
    expect(compileExpression(parse('first(entry.products).name'))).toBe('fx_.get(fx_.call(\'first\', fx_.path(\'entry\', entry, \'products\')), \'name\')')
    expect(compileExpression(parse('a && !b'))).toBe('(fx_.test(fx_.path(\'a\', a)) && fx_.test((!fx_.test(fx_.path(\'b\', b)))))')
    expect(compileExpression(parse('a || b'))).toBe('(fx_.test(fx_.path(\'a\', a)) || fx_.test(fx_.path(\'b\', b)))')
    expect(compileExpression(parse('a ?? \'x\''))).toBe('(fx_.path(\'a\', a) ?? \'x\')')
    expect(compileExpression(parse('a ? 1 : -2'))).toBe('(fx_.test(fx_.path(\'a\', a)) ? 1 : (-2))')
    expect(compileExpression(parse('-a'))).toBe('fx_.neg(fx_.path(\'a\', a))')
    const operators = { '==': 'eq', '!=': 'ne', '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge', '+': 'add', '-': 'sub', '*': 'mul', '/': 'div', '%': 'mod' }
    for (const [operator, name] of Object.entries(operators)) {
      expect(compileExpression(parse(`1 ${operator} 2`)), operator).toBe(`fx_.${name}(1, 2)`)
    }
    expect(compileExpression(parse('null == true'))).toBe('fx_.eq(null, true)')
  })

  it('escapes every text literal so nothing in it can end a string, an attribute or a template tag', () => {
    expect(jsString('Hello world 42')).toBe('\'Hello world 42\'')
    const tricky = `'"\`\${}</script>\\\n${String.fromCharCode(0x2028)}`
    const literal = jsString(tricky)
    expect(literal).toMatch(/^'[A-Za-z0-9 \\]*'$/)
    // Reading the literal back as JavaScript proves it means the same text.
    expect(new Function(`return ${literal}`)()).toBe(tricky)
    const nasty = parse('\'"); alert(1); //\' + \'{{ constructor }}\' + \'</script><script>x()</script>\'')
    const code = compileExpression(nasty)
    expect(code).not.toMatch(/["`{}<>\n]/)
    expect(code).not.toContain('alert(1)')
    expect(runCompiled(code)).toBe('"); alert(1); //{{ constructor }}</script><script>x()</script>')
  })

  it('binds roots and the runtime to the names a template uses', () => {
    const options = { runtime: 'shadeFx', names: { state: 'islandState' } }
    const code = compileExpression(parse('state.open ? entry.title : \'\''), options)
    expect(code).toBe('(shadeFx.test(shadeFx.path(\'state\', islandState, \'open\')) ? shadeFx.path(\'entry\', entry, \'title\') : \'\')')
    expect(runCompiled(code, values, runtime, options)).toBe('Hello')
  })

  it('refuses names that can\'t stand in template code, unknown functions and malformed input', () => {
    expect(() => compileExpression(parse('this.x'))).toThrow(/can't be used as the name of this/)
    expect(() => compileExpression(parse('new'))).toThrow(ExpressionError)
    expect(() => compileExpression(parse('window.location'))).toThrow(ExpressionError)
    expect(() => compileExpression(parse('entry'), { runtime: 'fx_; alert(1)' })).toThrow(/the runtime/)
    expect(() => compileExpression(parse('entry'), { names: { entry: 'a.b' } })).toThrow(ExpressionError)
    expect(() => compileExpression(parse('entry'), { runtime: 'entry' })).toThrow(/runtime's name/)
    expect(() => compileExpression(parse('alert(1)'))).toThrow(/not an approved function/)
    expect(() => compileExpression({ type: 'path', root: 'constructor', keys: [] })).toThrow(/reserved/)
    expect(() => compileExpression({ type: 'literal', value: '\u2028', extra: 1 })).toThrow(ExpressionError)
  })

  it('means what the interpreter means: the same value or the same error, for a thousand random expressions', () => {
    const random = seeded(2026)
    const scope: ScopeValues = { ...values, site: { name: 'Site' }, visitor: null, props: { title: 'P' }, item: { price: 3 }, _x: 1, event: { value: 'v' } }
    let agreed = 0
    for (let index = 0; index < 1000; index++) {
      const expression = randomExpression(random, 4)
      let code: string
      try {
        code = compileExpression(expression)
      } catch {
        continue // a name compiled code can't use (none here) or an unknown function: compiling refuses, as it should
      }
      const interpreted = outcome(() => evaluate(expression, scope, runtime))
      const compiled = outcome(() => runCompiled(code, scope))
      expect(compiled, code).toEqual(interpreted)
      agreed++
    }
    expect(agreed).toBeGreaterThan(500)
  })
})

describe('compileTemplate', () => {
  const expression = parse('upper(entry.title)')
  it('puts the code where each framework escapes it', () => {
    const code = compileExpression(expression)
    expect(compileTemplate(expression, 'jsx', { kind: 'text' })).toBe(`{${code}}`)
    expect(compileTemplate(expression, 'svelte', { kind: 'text' })).toBe(`{${code}}`)
    expect(compileTemplate(expression, 'vue', { kind: 'text' })).toBe(`{{ ${code} }}`)
    expect(compileTemplate(expression, 'jsx', { kind: 'attribute', name: 'aria-label' })).toBe(`aria-label={${code}}`)
    expect(compileTemplate(expression, 'svelte', { kind: 'attribute', name: 'title' })).toBe(`title={${code}}`)
    expect(compileTemplate(expression, 'vue', { kind: 'attribute', name: 'title' })).toBe(`:title="${code}"`)
  })

  it('refuses event handler attributes and names that aren\'t attributes', () => {
    expect(() => compileTemplate(expression, 'vue', { kind: 'attribute', name: 'onclick' })).toThrow(/can't be bound/)
    expect(() => compileTemplate(expression, 'jsx', { kind: 'attribute', name: 'onClick' })).toThrow(/can't be bound/)
    expect(() => compileTemplate(expression, 'svelte', { kind: 'attribute', name: 'title" onload="x' })).toThrow(/can't be bound/)
  })

  it('wraps a URL attribute in the runtime\'s url with its schemes, since escaping doesn\'t make a URL safe', () => {
    const script = parse('\'javascript:alert(1)\'')
    const code = compileExpression(script)
    expect(compileTemplate(script, 'vue', { kind: 'attribute', name: 'href' })).toBe(`:href="fx_.url(${code}, ['http', 'https', 'mailto', 'tel'])"`)
    expect(compileTemplate(script, 'jsx', { kind: 'attribute', name: 'src' })).toBe(`src={fx_.url(${code}, ['https'])}`)
    expect(compileTemplate(script, 'svelte', { kind: 'attribute', name: 'cite' })).toBe(`cite={fx_.url(${code}, ['http', 'https'])}`)
    expect(compileTemplate(script, 'svelte', { kind: 'attribute', name: 'poster', schemes: [] })).toBe(`poster={fx_.url(${code}, [])}`)
    expect(compileTemplate(script, 'jsx', { kind: 'attribute', name: 'href' }, { runtime: 'shadeFx' })).toBe(`href={shadeFx.url(${compileExpression(script, { runtime: 'shadeFx' })}, ['http', 'https', 'mailto', 'tel'])}`)
    for (const name of ['action', 'poster', 'data', 'ping', 'background', 'formtarget']) {
      const place = compileTemplate(script, 'jsx', { kind: 'attribute', name })
      expect(place.includes('fx_.url('), name).toBe(name !== 'formtarget')
    }
    // Run in the browser, the wrapped code refuses the script link and lets a good one through.
    const inner = (template: string) => template.slice('href={'.length, -1)
    expect(() => runCompiled(inner(compileTemplate(script, 'jsx', { kind: 'attribute', name: 'href' })))).toThrow(expect.objectContaining({ code: 'url' }))
    const fromState = inner(compileTemplate(parse('state.query'), 'jsx', { kind: 'attribute', name: 'href' }))
    expect(() => runCompiled(fromState, { state: { query: ' JavaScript:alert(1)' } })).toThrow(expect.objectContaining({ code: 'url' }))
    expect(runCompiled(fromState, { state: { query: '/search?q=x' } })).toBe('/search?q=x')
    expect(runCompiled(fromState, { state: { query: null } })).toBeNull()
  })

  it('refuses attributes no expression sets, and schemes no allow-list holds', () => {
    for (const name of ['style', 'srcdoc', 'formaction', 'srcset', 'imagesrcset', 'http-equiv', 'onload', 'ONCLICK', 'xlink:href', 'formAction']) {
      expect(() => compileTemplate(expression, 'vue', { kind: 'attribute', name }), name).toThrow(/can't be bound/)
    }
    // What the tree never lets a binding set either: names that clobber the DOM, a link's target and relation, a role.
    for (const name of ['id', 'name', 'target', 'rel', 'role']) {
      expect(() => compileTemplate(expression, 'vue', { kind: 'attribute', name }), name).toThrow(/can't be bound/)
    }
    for (const schemes of [['javascript'], ['data'], ['https', 'vbscript'], ['HTTPS'], ['https\'])+alert(1)//']]) {
      expect(() => compileTemplate(expression, 'vue', { kind: 'attribute', name: 'href', schemes }), schemes.join()).toThrow(ExpressionError)
    }
  })

  it('keeps a Vue attribute closed whatever the text holds', () => {
    const vue = compileTemplate(parse('\'" onmouseover="alert(1)\''), 'vue', { kind: 'attribute', name: 'title' })
    expect(vue.match(/"/g)).toHaveLength(2)
    expect(vue.startsWith(':title="') && vue.endsWith('"')).toBe(true)
  })
})

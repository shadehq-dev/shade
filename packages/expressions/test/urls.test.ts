import { describe, expect, it } from 'vitest'
import { binary, conditional, lit, path, readExpression, type Expression } from '../src/ast.ts'
import { ExpressionError } from '../src/errors.ts'
import { evaluate } from '../src/evaluate.ts'
import { parseFormula } from '../src/formula.ts'
import { createRuntime } from '../src/runtime.ts'
import { knownUrlProblem, LINK_SCHEMES, MAX_KNOWN_URLS, MEDIA_SCHEMES, SITE_ONLY, TOO_MANY_URLS, urlProblem, urlStartProblem } from '../src/urls.ts'

/*
 * URLs (editor plan rule 3): the scheme allow-list, applied to what an expression gives when it is saved (the texts
 * known then) and when it runs (the runtime's `url`), so neither a written nor a computed value becomes a script link.
 */

const parse = (formula: string) => {
  const parsed = parseFormula(formula)
  if (!parsed.ok) throw new Error(`${formula}: ${parsed.problem.message}`)
  return parsed.expression
}

const runtime = createRuntime({ locale: 'en' })

/** A balanced ternary over `leaves`, each branch chosen by its own condition (`b0`, `b1`...). */
const balanced = (leaves: readonly Expression[], from = 0): Expression => {
  if (leaves.length === 1) return leaves[0]!
  const half = Math.ceil(leaves.length / 2)
  return conditional(path(`b${from}`), balanced(leaves.slice(0, half), from + 1), balanced(leaves.slice(half), from + half))
}
const safe = (count: number) => Array.from({ length: count }, (_, index) => lit(`/page-${index}`))

describe('urlProblem', () => {
  it('refuses script, data and local schemes even when an allow-list names them', () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', 'blob:https://x']) {
      expect(urlProblem(url, [...LINK_SCHEMES, 'javascript', 'data', 'vbscript', 'file', 'blob']), url).toMatch(/not allowed/)
    }
    expect(urlProblem('/about', SITE_ONLY)).toBeNull()
    expect(urlProblem('https://example.com', SITE_ONLY)).toMatch(/Only an address on the site/)
  })

  it('checks the start of a URL whose scheme is already known', () => {
    expect(urlStartProblem('javascript:', LINK_SCHEMES)).toMatch(/javascript: are not allowed/)
    expect(urlStartProblem('JAVASCRIPT:', LINK_SCHEMES)).toMatch(/not allowed/)
    expect(urlStartProblem('java', LINK_SCHEMES)).toBeNull()
    expect(urlStartProblem('https://', LINK_SCHEMES)).toBeNull()
    expect(urlStartProblem('/shop/', LINK_SCHEMES)).toBeNull()
    expect(urlStartProblem('java\tscript:', LINK_SCHEMES)).toMatch(/spaces/)
    expect(urlStartProblem('https:', SITE_ONLY)).toMatch(/Only an address on the site/)
  })
})

describe('knownUrlProblem', () => {
  it('finds a refused URL in what flows straight to the result, pointing at it', () => {
    expect(knownUrlProblem(parse('\'javascript:alert(1)\''), LINK_SCHEMES)).toEqual({ at: '', message: expect.stringMatching(/javascript: are not allowed/) })
    expect(knownUrlProblem(parse('a ? \'/x\' : \'data:text/html,x\''), LINK_SCHEMES)).toMatchObject({ at: 'else' })
    expect(knownUrlProblem(parse('a ?? \'vbscript:x\''), LINK_SCHEMES)).toMatchObject({ at: 'right' })
    expect(knownUrlProblem(parse('\'javascript:\' + a'), LINK_SCHEMES)).toMatchObject({ at: 'left' })
    expect(knownUrlProblem(parse('\'java\' + \'script:\' + a'), LINK_SCHEMES)).toMatchObject({ at: 'left' })
    expect(knownUrlProblem(parse('(b ? \'java\' : \'/\') + \'script:x\''), LINK_SCHEMES)).toMatchObject({ at: '', message: expect.stringMatching(/javascript:/) })
    expect(knownUrlProblem(parse('\'http://example.com/a.mp4\''), MEDIA_SCHEMES)).toMatchObject({ message: expect.stringMatching(/http: are not allowed/) })
    expect(knownUrlProblem(parse('\'\''), LINK_SCHEMES)).toMatchObject({ message: 'A URL cannot be empty' })
  })

  it('leaves what depends on data to the runtime', () => {
    for (const formula of ['a', '\'https://example.com/\' + a', '\'/shop/\' + a', '\'mailto:\' + a', 'a + \'javascript:x\'', 'lower(\'JAVASCRIPT:x\')', 'a ?? \'/\'']) {
      expect(knownUrlProblem(parse(formula), LINK_SCHEMES), formula).toBeNull()
    }
  })

  it('stays small for an expression with many branches, refusing it rather than checking only some', () => {
    let formula = '\'/a\''
    for (let index = 0; index < 10; index++) formula = `(b ? ${formula} : '/b') + (c ? '/c' : '/d')`
    const started = performance.now()
    expect(knownUrlProblem(parse(formula), LINK_SCHEMES)).toEqual({ at: '', message: TOO_MANY_URLS })
    expect(performance.now() - started).toBeLessThan(500)
  })

  it('fails closed past the cap: a javascript: branch after 64 harmless ones is refused', () => {
    // The probe: 64 safe literals and one javascript: one, in a balanced ternary the tree accepts.
    const probe = balanced([...safe(MAX_KNOWN_URLS), lit('javascript:alert(1)')])
    expect(readExpression(probe).ok).toBe(true)
    expect(knownUrlProblem(probe, LINK_SCHEMES)).toEqual({ at: '', message: TOO_MANY_URLS })
    // Wherever the bad branch stands, and through ?? and + too.
    expect(knownUrlProblem(balanced([lit('javascript:alert(1)'), ...safe(MAX_KNOWN_URLS)]), LINK_SCHEMES)).toEqual({ at: '', message: TOO_MANY_URLS })
    expect(knownUrlProblem(binary('??', path('a'), balanced(safe(MAX_KNOWN_URLS + 1))), LINK_SCHEMES)).toEqual({ at: '', message: TOO_MANY_URLS })
    expect(knownUrlProblem(binary('+', balanced(safe(MAX_KNOWN_URLS + 1)), path('a')), LINK_SCHEMES)).toEqual({ at: '', message: TOO_MANY_URLS })
    expect(knownUrlProblem(binary('+', balanced(safe(9)), balanced(safe(8))), LINK_SCHEMES)).toEqual({ at: '', message: TOO_MANY_URLS })
  })

  it('checks every text up to the cap, the last one included', () => {
    expect(knownUrlProblem(balanced(safe(MAX_KNOWN_URLS)), LINK_SCHEMES)).toBeNull()
    expect(knownUrlProblem(balanced([...safe(MAX_KNOWN_URLS - 1), lit('javascript:alert(1)')]), LINK_SCHEMES)).toMatchObject({ message: expect.stringMatching(/javascript: are not allowed/) })
    // A start followed by data needs none of the right side's texts: its many branches are left to the runtime.
    expect(knownUrlProblem(binary('+', binary('+', lit('/shop/'), path('a')), balanced(safe(MAX_KNOWN_URLS + 1))), LINK_SCHEMES)).toBeNull()
  })
})

describe('the runtime\'s url', () => {
  it('gives an allowed URL, trimmed, and nothing for nothing', () => {
    expect(runtime.url('https://example.com/a')).toBe('https://example.com/a')
    expect(runtime.url('  /about ')).toBe('/about')
    expect(runtime.url('mailto:a@example.com')).toBe('mailto:a@example.com')
    expect(runtime.url(null)).toBeNull()
    expect(runtime.url(undefined)).toBeNull()
    expect(runtime.url('https://example.com/v.mp4', MEDIA_SCHEMES)).toBe('https://example.com/v.mp4')
  })

  it('throws for a refused URL, whatever the data or a visitor typed, never giving it back', () => {
    for (const url of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,<script>x</script>', '//evil.example', '/\\evil.example', '']) {
      expect(() => runtime.url(url), JSON.stringify(url)).toThrow(expect.objectContaining({ code: 'url' }))
    }
    expect(() => runtime.url('http://example.com/a.mp4', MEDIA_SCHEMES)).toThrow(/http: are not allowed/)
    expect(() => runtime.url('https://example.com', SITE_ONLY)).toThrow(/Only an address on the site/)
    expect(() => runtime.url(42)).toThrow(expect.objectContaining({ code: 'type' }))
    expect(() => runtime.url({ href: 'x' })).toThrow(ExpressionError)
  })

  it('refuses an allow-list that isn\'t one, or that names a script scheme', () => {
    expect(() => runtime.url('/a', ['javascript'])).toThrow(expect.objectContaining({ code: 'structure' }))
    expect(() => runtime.url('/a', 'https' as unknown as string[])).toThrow(expect.objectContaining({ code: 'structure' }))
    expect(() => runtime.url('/a', ['HTTPS:'])).toThrow(expect.objectContaining({ code: 'structure' }))
  })

  it('checks what an evaluated expression gives, such as state set from an input', () => {
    const value = evaluate(parse('state.query'), { state: { query: 'javascript:alert(document.cookie)' } }, runtime)
    expect(() => runtime.url(value)).toThrow(expect.objectContaining({ code: 'url' }))
  })
})

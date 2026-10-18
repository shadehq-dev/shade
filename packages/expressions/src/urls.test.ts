import { describe, expect, it } from 'vitest'
import { ExpressionError } from './errors'
import { evaluate } from './evaluate'
import { parseFormula } from './formula'
import { createRuntime } from './runtime'
import { knownUrlProblem, LINK_SCHEMES, MEDIA_SCHEMES, SITE_ONLY, urlProblem, urlStartProblem } from './urls'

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

  it('stays small for an expression with many branches', () => {
    let formula = '\'/a\''
    for (let index = 0; index < 10; index++) formula = `(b ? ${formula} : '/b') + (c ? '/c' : '/d')`
    expect(knownUrlProblem(parse(formula), LINK_SCHEMES)).toBeNull()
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

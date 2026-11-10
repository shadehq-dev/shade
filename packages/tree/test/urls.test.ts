import { URL_ATTRIBUTES } from '@shadestack/expressions'
import { describe, expect, it } from 'vitest'
import { GLOBAL_ATTRIBUTES, TAGS } from '../src/html.ts'
import { LINK_SCHEMES, safeUrl, urlProblem, WEB_SCHEMES } from '../src/urls.ts'

describe('urlProblem', () => {
  it('accepts web, mail and phone links and relative forms', () => {
    for (const url of ['https://example.com', 'http://example.com/a?b#c', 'mailto:hi@example.com', 'tel:+31201234567', '/about', '#top', '?page=2', './x', '../x']) {
      expect(urlProblem(url, LINK_SCHEMES), url).toBeNull()
    }
  })

  it('refuses script and data schemes, whatever their case', () => {
    for (const url of ['javascript:alert(1)', 'JavaScript:alert(1)', 'JAVASCRIPT:alert(1)', 'vbscript:msgbox(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd']) {
      expect(urlProblem(url, LINK_SCHEMES), url).toMatch(/not allowed/)
    }
  })

  it('refuses the tricks browsers undo: whitespace and control characters inside, backslashes, protocol-relative', () => {
    for (const url of ['java\tscript:alert(1)', 'java\nscript:alert(1)', 'java\u0000script:alert(1)', ' javascript:alert(1)', '\u0001javascript:alert(1)', '/\\evil.example', '\\\\evil.example', 'https://a b']) {
      expect(urlProblem(url, LINK_SCHEMES), JSON.stringify(url)).toMatch(/spaces, control characters or backslashes/)
    }
    expect(urlProblem('//evil.example', LINK_SCHEMES)).not.toBeNull()
  })

  it('refuses bare words and encoded schemes, which would read as a scheme or a relative path', () => {
    expect(urlProblem('about', LINK_SCHEMES)).not.toBeNull()
    expect(urlProblem('%6Aavascript:alert(1)', LINK_SCHEMES)).not.toBeNull()
    expect(urlProblem('jav​ascript:alert(1)', LINK_SCHEMES)).not.toBeNull()
  })

  it('needs a host for http(s) and keeps media to the web', () => {
    expect(urlProblem('https:evil', LINK_SCHEMES)).toMatch(/needs a host/)
    expect(urlProblem('https:///x', LINK_SCHEMES)).toMatch(/needs a host/)
    expect(urlProblem('mailto:a@b.c', WEB_SCHEMES)).toMatch(/not allowed/)
    expect(urlProblem('', LINK_SCHEMES)).toMatch(/empty/)
    expect(urlProblem(`https://example.com/${'a'.repeat(2000)}`, LINK_SCHEMES)).toMatch(/at most/)
  })
})

describe('safeUrl', () => {
  it('gives the trimmed URL, or null for anything refused', () => {
    expect(safeUrl('  https://example.com  ')).toBe('https://example.com')
    expect(safeUrl('javascript:alert(1)')).toBeNull()
    expect(safeUrl(42)).toBeNull()
    expect(safeUrl('mailto:a@b.c', WEB_SCHEMES)).toBeNull()
  })
})

describe('URL attributes', () => {
  // The expressions' template compiler has its own list for attributes a place doesn't describe (it can't import the
  // tree): every URL attribute the tree allows asks for the same schemes there, so neither changes alone (review
  // rendering 13).
  it('allow the same schemes as the expressions\' compiler gives them', () => {
    const specs = [...Object.entries(GLOBAL_ATTRIBUTES), ...Object.values(TAGS).flatMap(tag => Object.entries(tag.attributes ?? {}))]
    const urls = specs.filter(([, spec]) => spec.kind === 'url')
    expect(urls.length).toBeGreaterThan(0)
    for (const [name, spec] of urls) {
      expect(URL_ATTRIBUTES[name], name).toEqual((spec as { schemes: readonly string[] }).schemes)
    }
  })
})

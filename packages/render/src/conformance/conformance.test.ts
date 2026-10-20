import { describe, expect, it } from 'vitest'
import { pageHtml } from '../page'
import { resolvePage } from '../resolve'
import { FIXTURES, normalizeHtml } from './index'

describe('the conformance suite: the core (decision 0017)', () => {
  for (const fixture of FIXTURES) {
    it(`${fixture.name}: ${fixture.checks}`, () => {
      expect(pageHtml(resolvePage(fixture.input))).toBe(fixture.html)
    })
  }

  it('holds no fixture HTML with a script, an event handler or a script URL', () => {
    for (const fixture of FIXTURES) {
      expect(fixture.html, fixture.name).not.toMatch(/<script/i)
      for (const tag of fixture.html.match(/<[a-z][^>]*>/g) ?? []) {
        for (const [, name, value] of tag.matchAll(/\s([a-z-]+)(?:="([^"]*)")?/g)) {
          expect(name, `${fixture.name}: ${tag}`).not.toMatch(/^on/)
          if (name === 'href' || name === 'src') expect(value, `${fixture.name}: ${tag}`).not.toMatch(/^\s*(javascript|data|vbscript):/i)
        }
      }
    }
  })

  it('normalises only what doesn\'t change the page', () => {
    expect(normalizeHtml('<p  b="2" a=\'1\'   ><!--[--> x <!--]--></p ><img src="a" />\n<input disabled="">'))
      .toBe('<p a="1" b="2"> x </p><img src="a"><input disabled>')
    expect(normalizeHtml('<p title="&#39;&quot;">&#x27;</p><script type="application/json">{"a":1}</script>')).toBe('<p title="&#39;&quot;">\'</p>')
    expect(normalizeHtml('<p>a</p>')).not.toBe(normalizeHtml('<p>b</p>'))
    expect(normalizeHtml('<a href="/x">a</a>')).not.toBe(normalizeHtml('<a href="/y">a</a>'))
  })
})

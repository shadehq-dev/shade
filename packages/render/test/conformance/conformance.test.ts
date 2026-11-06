import { describe, expect, it } from 'vitest'
import { attributesHtml, escapeText, type HtmlOptions } from '../../src/html'
import { pageHtml } from '../../src/page'
import { resolvePage } from '../../src/resolve'
import { FIXTURES, normalizeHtml } from '../../src/conformance/index'

/** The suite's code component `badge` (decision 0021), as the core writes it. */
const code: HtmlOptions['code'] = (node, html) => node.name === 'badge'
  ? `<div${attributesHtml({ 'class': 'badge', 'data-tone': String(node.props.tone ?? '') })}><strong>${escapeText(String(node.props.label ?? ''))}</strong>${html(node.slots.children ?? [])}</div>`
  : ''

describe('the conformance suite: the core (decision 0017)', () => {
  for (const fixture of FIXTURES) {
    it(`${fixture.name}: ${fixture.checks}`, () => {
      expect(pageHtml(resolvePage(fixture.input), { code })).toBe(fixture.html)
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

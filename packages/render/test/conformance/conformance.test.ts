import { describe, expect, it } from 'vitest'
import { attributesHtml, escapeText, type HtmlOptions } from '../../src/html.ts'
import { pageHtml } from '../../src/page.ts'
import { renderServerIsland, resolvePage } from '../../src/resolve.ts'
import { CONFORMANCE_ISLAND_SECRET, DEFERRED_FIXTURES, FIXTURES, fixtureResult, normalizeHtml, withoutTokens } from '../../src/conformance/index.ts'
import { deferredIslands } from '../../src/defer.ts'
import { toHtml } from '../../src/html.ts'
import { openServerIsland, sealServerIslands } from '../../src/seal.ts'

/** The suite's code component `badge` (decision 0021), as the core writes it. */
const code: HtmlOptions['code'] = (node, html) => node.name === 'badge'
  ? `<div${attributesHtml({ 'class': 'badge', 'data-tone': String(node.props.tone ?? '') })}><strong>${escapeText(String(node.props.label ?? ''))}</strong>${html(node.slots.children ?? [])}</div>`
  : ''

describe('the conformance suite: the core (decision 0017)', () => {
  for (const fixture of FIXTURES) {
    it(`${fixture.name}: ${fixture.checks}`, () => {
      expect(pageHtml(fixtureResult(fixture), { code })).toBe(fixture.html)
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

describe('the conformance suite: deferred server islands, the core (decision 0017)', () => {
  for (const fixture of DEFERRED_FIXTURES) {
    it(`${fixture.name}: ${fixture.checks}`, async () => {
      const result = await sealServerIslands(resolvePage(fixture.input), CONFORMANCE_ISLAND_SECRET)
      const html = pageHtml(result, { code })
      expect(normalizeHtml(withoutTokens(html))).toBe(fixture.html)
      // Neither branch is on the page, readable or not.
      for (const piece of fixture.answers.flatMap(answer => answer.html).filter(Boolean)) expect(html).not.toContain(piece)
      const payloads = await Promise.all(deferredIslands(result.nodes).map(token => openServerIsland(token, CONFORMANCE_ISLAND_SECRET)))
      expect(fixture.answers.map(({ visitor }) => ({ visitor, html: payloads.map(payload => normalizeHtml(toHtml(renderServerIsland(payload!, { visitor }).nodes))) }))).toEqual(fixture.answers)
    })
  }
})

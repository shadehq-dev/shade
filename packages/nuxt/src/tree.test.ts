import { renderToString } from '@vue/server-renderer'
import { describe, expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { headData, resolvePage } from '@shadecms/render'
import { FIXTURES, normalizeHtml } from '@shadecms/render/conformance'
import { shadeHead, ShadeTree } from './tree'

describe('ShadeTree for Vue and Nuxt: the conformance suite (decision 0063)', () => {
  for (const fixture of FIXTURES) {
    it(`${fixture.name}: ${fixture.checks}`, async () => {
      const result = resolvePage(fixture.input)
      const warnings: string[] = []
      const app = createSSRApp({ render: () => h(ShadeTree, { result }) })
      app.config.warnHandler = message => warnings.push(message)
      app.config.compilerOptions.isCustomElement = tag => tag.startsWith('shade-')
      expect(normalizeHtml(await renderToString(app))).toBe(normalizeHtml(fixture.html))
      expect(warnings).toEqual([])
    })
  }
})

describe('shadeHead', () => {
  it('gives useHead the title, meta, links and the page\'s language', () => {
    const head = headData({ title: 'Over ons', canonical: 'https://example.org/over', language: 'nl' })
    expect(shadeHead(head)).toEqual({
      title: 'Over ons',
      htmlAttrs: { lang: 'nl' },
      meta: [{ property: 'og:title', content: 'Over ons' }, { property: 'og:type', content: 'website' }, { property: 'og:url', content: 'https://example.org/over' }, { property: 'og:locale', content: 'nl' }],
      link: [{ rel: 'canonical', href: 'https://example.org/over' }]
    })
  })
})

import { render } from 'svelte/server'
import { describe, expect, it } from 'vitest'
import { headData, resolvePage } from '@shadecms/render'
import { FIXTURES, normalizeHtml } from '@shadecms/render/conformance'
import ShadeHead from './ShadeHead.svelte'
import ShadeTree from './ShadeTree.svelte'

describe('ShadeTree for SvelteKit: the conformance suite (decision 0063)', () => {
  for (const fixture of FIXTURES) {
    it(`${fixture.name}: ${fixture.checks}`, () => {
      const html = render(ShadeTree, { props: { result: resolvePage(fixture.input) } }).body
      expect(normalizeHtml(html)).toBe(normalizeHtml(fixture.html))
    })
  }
})

describe('ShadeHead', () => {
  it('writes the head data in the head (Svelte puts the title last)', () => {
    const head = render(ShadeHead, { props: { head: headData({ title: 'Over <ons>', canonical: 'https://example.org/over', alternates: { en: 'https://example.org/en/about' } }) } }).head
    expect(normalizeHtml(head)).toBe('<meta content="Over &lt;ons&gt;" property="og:title"><meta content="website" property="og:type"><meta content="https://example.org/over" property="og:url"><link href="https://example.org/over" rel="canonical"><link href="https://example.org/en/about" hreflang="en" rel="alternate"><title>Over &lt;ons&gt;</title>')
  })
})

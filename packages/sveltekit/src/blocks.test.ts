import { render } from 'svelte/server'
import { describe, expect, it } from 'vitest'
import type { BlockNode } from '@shadestack/client'
import OwnForm from './OwnForm.test-fixture.svelte'
import ShadeBlocks from './ShadeBlocks.svelte'

const page = {
  locale: 'nl',
  media: {},
  links: { 'p-about': '/over-ons' },
  content: [
    { id: 'hero', type: 'hero', variant: 'centered', props: { eyebrow: '', headline: 'Welkom', subheadline: '', image: null, primaryLabel: 'Over ons', primaryLink: { kind: 'entry', collection: 'pages', id: 'p-about', newTab: false }, secondaryLabel: '', secondaryLink: null } },
    { id: 'cols', type: 'columns', variant: '2', props: { gap: 'md', verticalAlign: 'start', stackBelow: 'md', reverseWhenStacked: false }, children: [
      { id: 'c1', type: 'column', props: {}, children: [{ id: 'sp', type: 'spacer', variant: 'default', props: { size: 'sm' } }] }
    ] },
    { id: 'offer', type: 'shop.offer', props: { product: 'Zeilcursus' } },
    { id: 'form', type: 'form', props: {} }
  ] as BlockNode[]
}
const site = { links: {}, blockTemplates: { 'shop.offer': [{ id: 'cta', type: 'cta', variant: 'card', props: { headline: 'Nu: {{product}}', body: '', primaryLabel: 'Bekijk', primaryLink: null, secondaryLabel: '', secondaryLink: null } }] as BlockNode[] } }

const html = (props: Record<string, unknown>) => render(ShadeBlocks, { props: { page, site, ...props } as never }).body

describe('ShadeBlocks for SvelteKit (decision 0017)', () => {
  it('renders the content blocks, the layout blocks around their children, and templates', () => {
    const out = html({})
    expect(out).toContain('<h1 class="shade-hero__headline">Welkom</h1>')
    expect(out).toContain('href="/over-ons"')
    expect(out).toMatch(/<div class="shade-columns" data-count="2"/)
    expect(out).toContain('<div class="shade-spacer" data-variant="default" data-size="sm"')
    expect(out).toContain('<h2 class="shade-cta__headline">Nu: Zeilcursus</h2>')
    expect(out).not.toContain('<form')
    expect(out).not.toContain('data-block-id')
  })

  it('marks blocks for the visual editor in the preview, a template as one block', () => {
    const out = html({ preview: true })
    expect(out).toContain('data-block-id="hero"')
    expect(out).toContain('data-block-id="sp"')
    expect(out).toContain('data-block-id="offer"')
    expect(out).not.toContain('data-block-id="offer-0"')
    expect(out).not.toContain('data-block-id="form"')
  })

  it('uses the site’s own component for a block type', () => {
    expect(html({ components: { form: OwnForm } })).toContain('<form data-id="form">Mijn formulier</form>')
  })
})

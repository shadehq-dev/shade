import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { BlockNode } from '@shadestack/client'
import { ShadeBlocks, type ShadeBlockProps } from './blocks'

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

describe('ShadeBlocks for Next.js (decision 0042)', () => {
  it('renders the content blocks, the layout blocks around their children, and templates', () => {
    const html = renderToStaticMarkup(<ShadeBlocks page={page} site={site} />)
    expect(html).toContain('<h1 class="shade-hero__headline">Welkom</h1>')
    expect(html).toContain('href="/over-ons"')
    expect(html).toContain('<div class="shade-columns" data-count="2"')
    expect(html).toMatch(/<div class="shade-column"><div class="shade-block"><div class="shade-spacer" data-variant="default" data-size="sm"/)
    expect(html).toContain('<h2 class="shade-cta__headline">Nu: Zeilcursus</h2>')
    // A form needs data the site resolves itself: nothing without a component of the site's own.
    expect(html).not.toContain('form')
    expect(html).not.toContain('data-block-id')
  })

  it('marks blocks for the visual editor in the preview, a template as one block', () => {
    const html = renderToStaticMarkup(<ShadeBlocks page={page} site={site} preview />)
    expect(html).toContain('data-block-id="hero"')
    expect(html).toContain('data-block-id="sp"')
    expect(html).toContain('data-block-id="offer"')
    expect(html).not.toContain('data-block-id="offer-0"')
  })

  it('uses the site’s own component for a block type', () => {
    const Form = ({ block }: ShadeBlockProps) => <form data-id={block.id}>Mijn formulier</form>
    const html = renderToStaticMarkup(<ShadeBlocks page={page} site={site} components={{ form: Form }} />)
    expect(html).toContain('<form data-id="form">Mijn formulier</form>')
  })
})

import { describe, expect, it } from 'vitest'
import type { PublishedMedia } from '@shadestack/core/schema'
import { blockHtml, layoutElement, richTextToHtml } from './html'

const photo: PublishedMedia = {
  id: '11111111-1111-4111-8111-111111111111',
  url: 'https://admin.example.com/uploads/a.jpg',
  mime: 'image/jpeg',
  width: 1200,
  height: 800,
  alt: 'A "blue" sky',
  focal: null,
  variants: [{ width: 640, height: 427, format: 'webp', url: 'https://admin.example.com/uploads/a-640.webp' }]
}
const context = { media: { [photo.id]: photo }, links: { 'p-about': '/about' } }

describe('content blocks as HTML (decision 0017)', () => {
  it('renders rich text with the same nodes and marks as the site, escaped, with safe links only', () => {
    const doc = { type: 'doc', content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Title <b>' }] },
      { type: 'paragraph', content: [
        { type: 'text', text: 'Bold', marks: [{ type: 'bold' }] },
        { type: 'text', text: ' site', marks: [{ type: 'link', attrs: { href: 'https://example.com', target: '_blank' } }] },
        { type: 'text', text: ' evil', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }
      ] },
      { type: 'script', content: [{ type: 'text', text: 'never' }] }
    ] }
    expect(richTextToHtml(doc)).toBe('<h2>Title &lt;b&gt;</h2><p><strong>Bold</strong><a href="https://example.com" target="_blank" rel="noopener noreferrer"> site</a> evil</p>')
    expect(richTextToHtml(null)).toBe('')
  })

  it('renders a hero with its links and responsive image', () => {
    const html = blockHtml({ type: 'hero', variant: 'split', props: {
      eyebrow: '', headline: 'Welkom <in> de voorbeeld', subheadline: 'Alles op één plek',
      image: { mediaId: photo.id },
      primaryLabel: 'Over ons', primaryLink: { kind: 'entry', collection: 'pages', id: 'p-about', newTab: false },
      secondaryLabel: 'Bel', secondaryLink: { kind: 'url', url: 'tel:+31201234567', newTab: false }
    } }, context)!
    expect(html).toContain('<h1 class="shade-hero__headline">Welkom &lt;in&gt; de voorbeeld</h1>')
    expect(html).toContain('href="/about"')
    expect(html).toContain('href="tel:+31201234567"')
    expect(html).toContain('srcset="https://admin.example.com/uploads/a-640.webp 640w"')
    expect(html).toContain('alt="A &quot;blue&quot; sky"')
    expect(html).not.toContain('shade-hero__eyebrow')
  })

  it('renders a FAQ as an accordion or a list, and leaves blocks that need site data alone', () => {
    const faq = { headline: 'Vragen', intro: '', structuredData: false, items: [{ question: 'Wat kost het?', answer: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Weinig.' }] }] } }] }
    expect(blockHtml({ type: 'faq', variant: 'accordion', props: faq }, context)).toContain('<details class="shade-faq__item"><summary class="shade-faq__question">Wat kost het?</summary><div class="shade-faq__answer"><div class="shade-prose"><p>Weinig.</p></div></div></details>')
    expect(blockHtml({ type: 'faq', variant: 'list', props: faq }, context)).toContain('<div class="shade-faq__item"><dt class="shade-faq__question">Wat kost het?</dt>')
    for (const type of ['form', 'list', 'account', 'search', 'columns']) expect(blockHtml({ type, variant: undefined, props: {} }, context)).toBeNull()
  })

  it('gives the layout blocks as elements for the framework to fill', () => {
    // The section's image is an element of its own (no inline style), its children go in the inner element.
    const section = layoutElement({ type: 'section', variant: undefined, props: { background: 'image', backgroundImage: { mediaId: photo.id }, padding: 'lg', width: 'full', anchor: 'prijzen' } }, context)!
    expect(section).toMatchObject({
      tag: 'section',
      attrs: { 'class': 'shade-section', 'data-background': 'image', 'data-padding': 'lg', 'data-width': 'full', 'id': 'prijzen' },
      inner: { tag: 'div', attrs: { class: 'shade-section__inner' } }
    })
    expect(section.attrs.style).toBeUndefined()
    expect(section.background).toContain('<img src="https://admin.example.com/uploads/a.jpg"')
    expect(layoutElement({ type: 'columns', variant: '3', props: { gap: 'sm', verticalAlign: 'center', stackBelow: 'md', reverseWhenStacked: false } }, context)?.attrs).toMatchObject({ 'data-count': '3', 'data-align': 'center' })
    expect(layoutElement({ type: 'hero', variant: undefined, props: {} }, context)).toBeNull()
  })
})

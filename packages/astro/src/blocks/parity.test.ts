import { experimental_AstroContainer as AstroContainer } from 'astro/container'
import { icons } from '@iconify-json/lucide'
import { describe, expect, it } from 'vitest'
import { blockHtml, iconsFrom, layoutElement, type HtmlContext } from '@shadecms/client'
import { getBlock, type RenderContext } from '@shadecms/shade/blocks'
import type { PublicMedia } from '@shadecms/shade/schema'
import { blockComponents } from './components'

/*
 * One markup for SHADE's blocks (frontend plan step 10): every block @shadecms/client renders comes out as the Astro
 * component's markup, in every variant, so `blocks.css` styles sites in any framework the same as SHADE's own. Both are
 * rendered with the same props and compared after normalising what does not matter (attribute order, whitespace
 * between tags, how an empty attribute or an apostrophe is written).
 */

const photo: PublicMedia = {
  id: '11111111-1111-4111-8111-111111111111',
  url: 'https://cms.example.com/uploads/a.jpg',
  mime: 'image/jpeg',
  size: 120_000,
  width: 1200,
  height: 800,
  alt: 'A "blue" sky, it\'s calm',
  focal: { x: 0.25, y: 0.75 },
  variants: [
    { width: 1280, height: 853, format: 'webp', url: 'https://cms.example.com/uploads/a-1280.webp' },
    { width: 640, height: 427, format: 'webp', url: 'https://cms.example.com/uploads/a-640.webp' },
    { width: 640, height: 427, format: 'avif', url: 'https://cms.example.com/uploads/a-640.avif' }
  ]
}
const pdf: PublicMedia = { ...photo, id: '22222222-2222-4222-8222-222222222222', url: 'https://cms.example.com/uploads/prijzen.pdf', mime: 'application/pdf', size: 2_500_000, width: 0, height: 0, focal: null, variants: [] }

const context = {
  media: { [photo.id]: photo, [pdf.id]: pdf },
  links: { 'p-about': '/over-ons' },
  locale: 'nl',
  preview: false
} as unknown as RenderContext
const html: HtmlContext = { media: context.media, links: context.links, locale: 'nl', icon: iconsFrom(icons) }

const doc = (text: string) => ({ type: 'doc', content: [
  { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Kop' }] },
  { type: 'paragraph', content: [
    { type: 'text', text: text, marks: [{ type: 'bold' }] },
    { type: 'text', text: ' met een link', marks: [{ type: 'link', attrs: { href: 'https://example.com', target: '_blank' } }] }
  ] },
  { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Punt' }] }] }] }
] })
const about = { kind: 'entry', collection: 'pages', id: 'p-about', newTab: false }
const external = { kind: 'url', url: 'https://example.com/route', newTab: true }

/** Props with every part filled in, and with the optional ones left empty. */
const SAMPLES: Record<string, Record<string, unknown>[]> = {
  'hero': [
    { eyebrow: 'Voorbeeld', headline: 'Welkom <in> de voorbeeld', subheadline: 'Alles op één plek', image: { mediaId: photo.id }, primaryLabel: 'Over ons', primaryLink: about, secondaryLabel: 'Route', secondaryLink: external },
    { eyebrow: '', headline: 'Alleen een kop', subheadline: '', image: null, primaryLabel: '', primaryLink: null, secondaryLabel: 'Zonder link', secondaryLink: null }
  ],
  'rich-text': [{ content: doc('Vet'), width: 'normal' }, { content: doc('Smal'), width: 'narrow' }],
  'cta': [
    { headline: 'Klaar om te beginnen?', body: 'Neem contact op.', primaryLabel: 'Contact', primaryLink: about, secondaryLabel: 'Meer', secondaryLink: external },
    { headline: 'Kort', body: '', primaryLabel: 'Contact', primaryLink: about, secondaryLabel: '', secondaryLink: null }
  ],
  'features': [
    { headline: 'Wat we doen', intro: 'Drie dingen.', columns: '3', items: [
      { icon: 'i-lucide-anchor', title: 'Ontwerp', description: 'Mooi en snel.', link: about },
      { icon: '', title: 'Bouw', description: '', link: null },
      { icon: 'i-lucide-does-not-exist', title: 'Beheer', description: 'Zelf aanpassen.', link: external }
    ] },
    { headline: '', intro: '', columns: '2', items: [{ icon: 'i-lucide-ship', title: 'Alleen', description: 'Eén.', link: null }] }
  ],
  'faq': [
    { headline: 'Vragen', intro: 'Veelgesteld.', structuredData: true, items: [{ question: 'Wat kost het?', answer: doc('Weinig') }, { question: 'Hoe <lang>?', answer: doc('Even') }] },
    { headline: '', intro: '', structuredData: false, items: [{ question: 'Alleen?', answer: doc('Ja') }] }
  ],
  'download': [
    { file: { mediaId: pdf.id }, title: 'Prijslijst', description: 'Alle prijzen van 2026.', label: 'Downloaden' },
    { file: { mediaId: pdf.id }, title: '', description: '', label: 'Download' }
  ],
  'spacer': [{ size: 'md' }, { size: 'xl' }]
}

/** HTML in a form where only what matters differs. */
function normalise(markup: string): string {
  const VOID = new Set(['img', 'source', 'br', 'hr', 'input', 'meta', 'link'])
  return markup
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/&#39;|&#x27;/g, '\'')
    .replace(/>\s+</g, '><')
    .replace(/<([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*(\/?)>/g, (_, tag: string, rawAttrs: string, selfClosing: string) => {
      const list = [...rawAttrs.matchAll(/([^\s=>/]+)(?:="([^"]*)")?/g)]
        .filter(([, name]) => !name!.startsWith('data-astro-'))
        .map(([, name, value]) => `${name}="${(value ?? '').replace(/\s+/g, ' ').trim()}"`)
        .sort()
      const open = `<${tag.toLowerCase()}${list.length ? ` ${list.join(' ')}` : ''}>`
      return selfClosing && !VOID.has(tag.toLowerCase()) ? `${open}</${tag.toLowerCase()}>` : open
    })
    .replace(/<\/(img|source|br|hr|input|meta|link)>/g, '')
    .trim()
}

const container = await AstroContainer.create()
const astro = (type: string, variant: string | undefined, props: Record<string, unknown>) => container.renderToString(blockComponents[type]!, {
  props: { id: 'b1', variant, props, children: [], context }
})

describe('one markup for SHADE\'s blocks (frontend plan step 10)', () => {
  for (const [type, samples] of Object.entries(SAMPLES)) {
    const variants = getBlock(type)?.variants?.map(variant => variant.value) ?? [undefined]
    for (const variant of variants) {
      it(`${type}${variant ? ` (${variant})` : ''} renders the same with Astro and @shadecms/client`, async () => {
        for (const props of samples) {
          const expected = normalise(await astro(type, variant, props))
          // Something rendered: not two empty strings that match.
          expect(expected).toContain(`class="shade-${type === 'rich-text' ? 'rich-text' : type}`)
          expect(normalise(blockHtml({ type, variant, props }, html)!)).toBe(expected)
        }
      })
    }
  }

  it('lays out sections, columns and grids the same', async () => {
    const layouts: [string, string | undefined, Record<string, unknown>][] = [
      ['section', undefined, { background: 'image', backgroundImage: { mediaId: photo.id }, padding: 'lg', width: 'container', anchor: 'prijzen' }],
      ['section', undefined, { background: 'surface', backgroundImage: null, padding: 'sm', width: 'full', anchor: '' }],
      ['columns', '3', { gap: 'sm', verticalAlign: 'center', stackBelow: 'md', reverseWhenStacked: true }],
      ['columns', '2', { gap: 'md', verticalAlign: 'start', stackBelow: 'sm', reverseWhenStacked: false }],
      ['column', undefined, {}],
      ['grid', 'cards', { columns: '3', gap: 'md' }]
    ]
    const element = (attrs: Record<string, string>) => Object.entries(attrs).map(([name, value]) => ` ${name}="${value.replace(/"/g, '&quot;')}"`).join('')
    for (const [type, variant, props] of layouts) {
      const layout = layoutElement({ type, variant, props }, html)!
      const inside = `${layout.background !== undefined ? `<div class="shade-section__background">${layout.background}</div>` : ''}${layout.inner ? `<${layout.inner.tag}${element(layout.inner.attrs)}></${layout.inner.tag}>` : ''}`
      expect(normalise(`<${layout.tag}${element(layout.attrs)}>${inside}</${layout.tag}>`)).toBe(normalise(await astro(type, variant, props)))
    }
  })
})

import { experimental_AstroContainer as AstroContainer } from 'astro/container'
import { icons } from '@iconify-json/lucide'
import { describe, expect, it } from 'vitest'
import { blockHtml, htmlContext, iconsFrom, layoutElement, prepareBlocks, type HtmlContext, type RenderBlock } from '@shadestack/client'
import { getBlock, type RenderContext } from '@shadestack/core/blocks'
import type { BlockNode, DataResult, PublishedMedia } from '@shadestack/core/schema'
import { blockComponents } from './components'

/*
 * One markup for SHADE's blocks (frontend plan step 10): every block @shadestack/client renders comes out as the Astro
 * component's markup, in every variant, so `blocks.css` styles sites in any framework the same as SHADE's own. Both are
 * rendered with the same props and compared after normalising what does not matter (attribute order, whitespace
 * between tags, how an empty attribute or an apostrophe is written).
 */

const photo: PublishedMedia = {
  id: '11111111-1111-4111-8111-111111111111',
  url: 'https://admin.example.com/uploads/a.jpg',
  mime: 'image/jpeg',
  size: 120_000,
  width: 1200,
  height: 800,
  alt: 'A "blue" sky, it\'s calm',
  focal: { x: 0.25, y: 0.75 },
  variants: [
    { width: 1280, height: 853, format: 'webp', url: 'https://admin.example.com/uploads/a-1280.webp' },
    { width: 640, height: 427, format: 'webp', url: 'https://admin.example.com/uploads/a-640.webp' },
    { width: 640, height: 427, format: 'avif', url: 'https://admin.example.com/uploads/a-640.avif' }
  ]
}
const pdf: PublishedMedia = { ...photo, id: '22222222-2222-4222-8222-222222222222', url: 'https://admin.example.com/uploads/prijzen.pdf', mime: 'application/pdf', size: 2_500_000, width: 0, height: 0, focal: null, variants: [] }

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
      it(`${type}${variant ? ` (${variant})` : ''} renders the same with Astro and @shadestack/client`, async () => {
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

// Blocks with data the site resolves (frontend plan step 11): the cards and list items, the page's other languages.
const itemPhoto: PublishedMedia = { ...photo, id: '33333333-3333-4333-8333-333333333333', url: 'https://admin.example.com/uploads/b.jpg', alt: 'Fietsenrek' }
const data: Record<string, DataResult> = {
  b1: {
    fields: [
      { name: 'title', kind: 'text', label: 'Titel' },
      { name: 'date', kind: 'date', label: 'Datum' },
      { name: 'image', kind: 'image', label: 'Foto' },
      { name: 'body', kind: 'richtext', label: 'Tekst' },
      { name: 'kind', kind: 'select', label: 'Soort', options: [{ label: 'Nieuws', value: 'news' }] }
    ],
    items: [
      { id: 'i1', data: { title: 'Nieuwe <fietsenrek>', date: '2026-10-01', image: { mediaId: itemPhoto.id }, body: doc('Tien plekken'), kind: 'news' }, media: { [itemPhoto.id]: itemPhoto }, links: {}, path: '/nieuws/nieuw-fietsenrek' },
      { id: 'i2', data: { title: 'Zonder pagina', date: '', image: null, body: null, kind: 'news' }, media: {}, links: {} }
    ]
  }
}
const withData = { ...context, data, alternates: { nl: '/over-ons', en: '/en/about-us' } } as unknown as RenderContext
const htmlWithData = htmlContext({ page: { media: context.media, links: context.links, locale: 'nl' }, site: { links: {} }, data, alternates: { nl: '/over-ons', en: '/en/about-us' }, icon: iconsFrom(icons) })

/** A tree as the framework packages render it: content blocks as HTML, layout blocks as elements around their children. */
function renderTree(blocks: RenderBlock[], context: HtmlContext): string {
  const element = (tag: string, attrs: Record<string, string>, inside: string) => `<${tag}${Object.entries(attrs).map(([name, value]) => ` ${name}="${value.replace(/"/g, '&quot;')}"`).join('')}>${inside}</${tag}>`
  return blocks.map((block) => {
    const layout = layoutElement(block, context)
    if (!layout) return blockHtml(block, context) ?? ''
    if (layout.html !== undefined) return element(layout.tag, layout.attrs, layout.html)
    const children = renderTree(block.children, context)
    const background = layout.background !== undefined ? `<div class="shade-section__background">${layout.background}</div>` : ''
    return element(layout.tag, layout.attrs, background + (layout.inner ? element(layout.inner.tag, layout.inner.attrs, children) : children))
  }).join('')
}

describe('blocks with the site\'s data (frontend plan step 11)', () => {
  const astroWith = (type: string, variant: string | undefined, props: Record<string, unknown>, children: BlockNode[] = []) => container.renderToString(blockComponents[type]!, {
    props: { id: 'b1', variant, props, children, context: withData }
  })

  it('renders cards with their fields, links and images the same', async () => {
    for (const variant of getBlock('cards')?.variants?.map(entry => entry.value) ?? []) {
      for (const props of [
        { source: 'collection:posts', show: [{ field: 'image', label: '' }, { field: 'title', label: '' }, { field: 'date', label: 'Datum' }, { field: 'body', label: '' }, { field: 'kind', label: '' }], columns: '3', empty: '' },
        { source: 'collection:posts', show: [{ field: 'title', label: 'Titel' }], columns: '1', empty: 'Geen berichten' }
      ]) {
        const expected = normalise(await astroWith('cards', variant, props))
        expect(expected).toContain('class="shade-cards')
        expect(normalise(blockHtml({ id: 'b1', type: 'cards', variant, props }, htmlWithData)!)).toBe(expected)
      }
    }
    // No items: the empty text, in both.
    const empty = { source: 'collection:posts', show: [], columns: '2', empty: 'Geen berichten' }
    expect(normalise(blockHtml({ id: 'none', type: 'cards', variant: 'cards', props: empty }, htmlWithData)!)).toContain('Geen berichten')
  })

  it('renders the language switcher the same', async () => {
    for (const props of [{ label: 'Taal' }, { label: '' }]) {
      const expected = normalise(await astroWith('language-switcher', 'default', props))
      expect(expected).toContain('class="shade-languages')
      expect(normalise(blockHtml({ id: 'b1', type: 'language-switcher', variant: 'default', props }, htmlWithData)!)).toBe(expected)
    }
  })

  it('repeats a list\'s blocks for every item, with the item\'s values bound in', async () => {
    const children: BlockNode[] = [
      { id: 'c1', type: 'rich-text', variant: 'plain', props: { width: 'normal', content: doc('Item') } },
      { id: 'c2', type: 'cta', variant: 'card', props: { headline: { bind: 'title' }, body: '', primaryLabel: 'Lees', primaryLink: about, secondaryLabel: '', secondaryLink: null } }
    ]
    for (const props of [{ source: 'collection:posts', columns: '2', empty: '' }]) {
      const node: BlockNode = { id: 'b1', type: 'list', variant: 'cards', props, children }
      const expected = normalise(await astroWith('list', 'cards', props, children))
      expect(expected).toContain('Nieuwe &lt;fietsenrek&gt;')
      expect(normalise(renderTree(prepareBlocks([node], { data }), htmlWithData))).toBe(expected)
    }
    // Without items: the empty text.
    const lonely: BlockNode = { id: 'none', type: 'list', variant: 'cards', props: { source: 'collection:posts', columns: '2', empty: 'Nog niets' }, children }
    expect(renderTree(prepareBlocks([lonely], { data }), htmlWithData)).toContain('<p class="shade-list__empty">Nog niets</p>')
  })
})

describe('one h1 per page (frontend plan step 12)', () => {
  it('gives the h1 to the page\'s first Hero and an h2 to a later one, in both renderers', async () => {
    const props = SAMPLES.hero![0]!
    for (const [headingBlockId, tag] of [['b1', 'h1'], ['other', 'h2']] as const) {
      const expected = normalise(await container.renderToString(blockComponents.hero!, { props: { id: 'b1', variant: 'centered', props, children: [], context: { ...context, headingBlockId } } }))
      expect(expected).toContain(`<${tag} class="shade-hero__headline">`)
      expect(normalise(blockHtml({ id: 'b1', type: 'hero', variant: 'centered', props }, { ...html, headingBlockId })!)).toBe(expected)
    }
  })
})

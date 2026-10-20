import type { BlockNode } from '../types'

/*
 * Block trees as SHADE stored them before decision 0014 (the blocks field's old value): every one of the 17 standard
 * blocks with realistic content, nested blocks (a section holding columns holding blocks, a grid), the data blocks (a
 * List with an item template whose props show the item's fields, Cards showing chosen fields), a plugin's block and a
 * page's text in another language. Each is exactly what the old save stored: variants set, repeater items with ids,
 * containers with their `children` (an empty one too), leaf blocks without. The conversion, the migration and the
 * gate are tested on them.
 */

const doc = (...paragraphs: string[]) => ({ type: 'doc', content: paragraphs.map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] })) })
export const IMAGE = { mediaId: '6f1c2a60-3b7e-4d4a-9c2b-1f0e5d6a7b8c' }
export const PDF = { mediaId: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d' }
export const LINKED_PAGE = { kind: 'entry', collection: 'pages', id: '0b8f7e1a-2c3d-4e5f-8a9b-0c1d2e3f4a5b', newTab: false }

export const hero: BlockNode = {
  id: 'hero-1',
  type: 'hero',
  variant: 'split',
  props: {
    eyebrow: 'Welkom',
    headline: 'Bakkerij De Voorbeeld',
    subheadline: 'Elke ochtend vers brood, sinds 1952.',
    image: IMAGE,
    primaryLabel: 'Bekijk ons assortiment',
    primaryLink: LINKED_PAGE,
    secondaryLabel: 'Route',
    secondaryLink: { kind: 'url', url: 'https://maps.example.com/voorbeeld', newTab: true }
  }
}

export const richText: BlockNode = {
  id: 'text-1',
  type: 'rich-text',
  variant: 'plain',
  props: {
    content: {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Over ons' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Wij bakken met ' }, { type: 'text', marks: [{ type: 'bold' }], text: 'zuurdesem' }, { type: 'text', text: '.' }] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Brood' }] }] }] }
      ]
    },
    width: 'narrow'
  }
}

export const cta: BlockNode = {
  id: 'cta-1',
  type: 'cta',
  variant: 'banner',
  props: { headline: 'Bestel voor morgen', body: 'Voor 16:00 besteld, morgen klaar.', primaryLabel: 'Bestellen', primaryLink: { kind: 'url', url: '/bestellen', newTab: false }, secondaryLabel: '', secondaryLink: null }
}

export const features: BlockNode = {
  id: 'features-1',
  type: 'features',
  variant: 'cards',
  props: {
    headline: 'Waarom De Voorbeeld',
    intro: 'Drie redenen.',
    columns: '3',
    items: [
      { id: 'f-fresh', icon: 'i-lucide-wheat', title: 'Vers', description: 'Elke nacht gebakken.', link: null },
      { id: 'f-local', icon: 'i-lucide-map-pin', title: 'Lokaal', description: 'Graan uit de regio.', link: { kind: 'url', url: '/graan', newTab: false } },
      { id: 'f-kind', icon: 'i-lucide-heart', title: 'Vriendelijk', description: '', link: null }
    ]
  }
}

export const faq: BlockNode = {
  id: 'faq-1',
  type: 'faq',
  variant: 'accordion',
  props: {
    headline: 'Veelgestelde vragen',
    intro: '',
    items: [
      { id: 'q-open', question: 'Wanneer zijn jullie open?', answer: doc('Van dinsdag tot zaterdag.') },
      { id: 'q-gluten', question: 'Hebben jullie glutenvrij?', answer: doc('Ja, op vrijdag.', 'Bestel vooraf.') }
    ],
    structuredData: true
  }
}

export const form: BlockNode = {
  id: 'form-1',
  type: 'form',
  variant: 'card',
  props: { form: null, headline: 'Contact', intro: 'Stel je vraag.' }
}

export const search: BlockNode = { id: 'search-1', type: 'search', variant: 'default', props: { headline: 'Zoeken', placeholder: 'Wat zoek je?' } }

export const spacer: BlockNode = { id: 'spacer-1', type: 'spacer', variant: 'divider', props: { size: 'lg' } }

export const download: BlockNode = { id: 'download-1', type: 'download', variant: 'card', props: { file: PDF, title: 'Prijslijst', description: 'Alle prijzen van dit seizoen.', label: 'Download' } }

export const account: BlockNode = {
  id: 'account-1',
  type: 'account',
  variant: 'bar',
  props: { signedIn: 'Welkom terug, {name}.', signedOut: 'Log in voor je bestellingen.', accountLabel: 'Mijn account', signInLabel: 'Inloggen' }
}

export const languageSwitcher: BlockNode = { id: 'languages-1', type: 'language-switcher', variant: 'inline', props: { label: 'Taal' } }

/** A section holding two columns of blocks: nesting three levels deep. */
export const section: BlockNode = {
  id: 'section-1',
  type: 'section',
  variant: 'default',
  props: { background: 'surface', backgroundImage: null, padding: 'lg', width: 'container', anchor: 'over-ons' },
  children: [{
    id: 'columns-1',
    type: 'columns',
    variant: '2',
    props: { gap: 'lg', verticalAlign: 'center', stackBelow: 'md', reverseWhenStacked: true },
    children: [
      { id: 'column-1', type: 'column', variant: 'default', props: {}, children: [richText, spacer] },
      // An empty column: a container with `children: []`.
      { id: 'column-2', type: 'column', variant: 'default', props: {}, children: [] }
    ]
  }]
}

export const grid: BlockNode = {
  id: 'grid-1',
  type: 'grid',
  variant: 'cards',
  props: { columns: '2', gap: 'md' },
  children: [cta, download]
}

/** A List (decision 0005): its children are the item template, their props showing the item's fields. */
export const list: BlockNode = {
  id: 'list-1',
  type: 'list',
  variant: 'cards',
  props: { source: 'collection:posts', parameters: { sort: '-publishedAt', limit: 6 }, live: false, columns: '3', empty: 'Nog geen nieuws.' },
  children: [{
    id: 'list-item-hero',
    type: 'hero',
    variant: 'centered',
    props: { eyebrow: '', headline: { bind: 'title' }, subheadline: { bind: 'excerpt' }, image: null, primaryLabel: 'Lees meer', primaryLink: null, secondaryLabel: '', secondaryLink: null }
  }]
}

/** Cards showing fields editors chose, their labels translated by item id. */
export const cards: BlockNode = {
  id: 'cards-1',
  type: 'cards',
  variant: 'cards',
  props: {
    source: 'collection:posts',
    parameters: { sort: 'title', limit: 3 },
    live: true,
    show: [{ id: 'show-title', field: 'title', label: 'Titel' }, { id: 'show-date', field: 'date', label: '' }],
    columns: '3',
    empty: ''
  }
}

/** Every one of the 17 standard blocks, as one page stored them. */
export const everyBlock: BlockNode[] = [hero, features, faq, form, search, section, grid, list, cards, account, languageSwitcher]

/** The 17 standard block types (`builtinBlocks`), each of which `everyBlock` holds. */
export const STANDARD_TYPES = ['hero', 'rich-text', 'cta', 'features', 'faq', 'form', 'search', 'section', 'columns', 'column', 'grid', 'list', 'cards', 'download', 'account', 'language-switcher', 'spacer'] as const

/** A plugin's block (`<plugin>.<block>`), nested in a section: stored like any other. */
export const pluginBlock: BlockNode = {
  id: 'booking-1',
  type: 'acme.booking',
  variant: 'default',
  props: { headline: 'Maak een afspraak', service: 'a6b5c4d3-e2f1-4a0b-9c8d-7e6f5a4b3c2d', showPrices: true, slots: [{ id: 's1', label: 'Ochtend' }] }
}

export const withPluginBlock: BlockNode[] = [{ ...section, id: 'section-2', props: { ...section.props, anchor: '' }, children: [pluginBlock] }]

/**
 * The page's text in English (a `pages_locales` row's `content`, decision 0005): by block id, repeater items by item
 * id. It stays as it is: node trees keep the block ids.
 */
export const englishText = {
  'hero-1': { eyebrow: 'Welcome', headline: 'De Voorbeeld Bakery', subheadline: 'Fresh bread every morning, since 1952.', primaryLabel: 'See what we bake' },
  'faq-1': { headline: 'Questions', items: [{ id: 'q-gluten', question: 'Do you have gluten-free?', answer: doc('Yes, on Fridays.') }] },
  'cards-1': { show: [{ id: 'show-title', label: 'Title' }] },
  'text-1': { content: doc('About us.') }
}

import { hex, ref, themeStyleSheet } from '@shadestack/styles'
import { describe, expect, it } from 'vitest'
import { exclusive, repeated } from '../src/branches.ts'
import { checkPage, each, el, entry, iff, inMain, issuesOf, lit, prop, rulesOf, slot, txt, use } from './testing/helpers.ts'

/*
 * Where Webflow's audit stops: inside components (nested, with slots and properties passed on), and through every
 * branch. The rules' own tests cover each rule there; these cover the reach itself.
 */

describe('inside components', () => {
  const components = {
    // A card holds a button component; the card's slot goes on into the button's.
    'card': { nodes: [el('article', {}, [el('h2', {}, [txt(prop('title'))]), use('button', { props: { label: prop('cta') }, slots: { icon: [slot('icon')] } }, 'card-button')], { id: 'card-root' })] },
    'button': { nodes: [el('button', { type: 'button' }, [slot('icon'), txt(prop('label'), 'button-label')], { id: 'button-el' })] },
    'button-row': { nodes: [use('button', { props: { label: prop('label') } }, 'row-button')] }
  }

  it('gives the instance path from the page down to the node', () => {
    const report = checkPage({ page: inMain(use('card', { props: { title: lit({ en: 'Plans' }), cta: lit({ en: '' }) } }, 'card-1')), components })
    // The page leaves the card's call to action empty, so the button two components down is empty.
    expect(issuesOf(report, 'button-empty')).toMatchObject([{
      nodeId: 'button-el',
      treeId: 'button',
      component: 'button',
      instances: [{ treeId: 'page-1', nodeId: 'card-1', component: 'card' }, { treeId: 'card', nodeId: 'card-button', component: 'button' }]
    }])
  })

  it('follows a property through two components to the text that shows it', () => {
    expect(rulesOf(checkPage({ page: inMain(use('card', { props: { title: lit({ en: 'Plans' }), cta: lit({ en: 'Buy' }) } })), components }))).toEqual([])
    // A binding the checker can't know (the entry's field) is taken to show something.
    expect(rulesOf(checkPage({ page: inMain(use('card', { props: { title: lit({ en: 'Plans' }), cta: entry('cta') } })), components }))).toEqual([])
  })

  it('passes a slot on from one component into the next', () => {
    const icon = el('img', { src: '/media/cart.svg', alt: 'Cart' })
    const report = checkPage({ page: inMain(use('card', { props: { title: lit({ en: 'Plans' }), cta: lit({ en: '' }) }, slots: { icon: [icon] } })), components })
    // The image's alt text from the page names the button inside the card.
    expect(rulesOf(report)).toEqual([])
  })

  it('puts an instance\'s classes on the top element of what it renders, through a component at the top', () => {
    const styles = { ...themeStyleSheet(theme), classes: [{ id: 'ghost', name: 'Ghost', rules: [{ declarations: { color: hex('#eeeeee') } }] }] }
    const report = checkPage({ page: inMain(use('button-row', { classes: ['ghost'], props: { label: lit({ en: 'Go' }) } }, 'row')), components, styles })
    expect(issuesOf(report, 'contrast')).toMatchObject([{ nodeId: 'button-label', instances: [{ nodeId: 'row' }, { nodeId: 'row-button' }] }])
  })
})

describe('through every branch', () => {
  it('tells branches that never show together from those that may', () => {
    const then = { key: 1, branch: 'then' as const, repeats: false }
    const otherwise = { key: 1, branch: 'else' as const, repeats: false }
    const items = { key: 0, branch: 'items' as const, repeats: true }
    expect(exclusive([then], [otherwise])).toBe(true)
    expect(exclusive([then], [then])).toBe(false)
    expect(exclusive([then], [])).toBe(false)
    expect(exclusive([then], [{ key: 2, branch: 'then', repeats: false }])).toBe(false)
    // Inside a list, each item takes its own branch.
    expect(exclusive([items, then], [items, otherwise])).toBe(false)
    expect(exclusive([{ key: 0, branch: 'items', repeats: true }], [{ key: 0, branch: 'empty', repeats: false }])).toBe(true)
    expect(repeated([then])).toBe(false)
    expect(repeated([items, then])).toBe(true)
  })

  it('checks content in a branch an editor can\'t see while editing (the else of a condition that holds now)', () => {
    const report = checkPage(inMain(iff(entry('signedIn'), [el('p', {}, [txt('Welcome back')])], [el('img', { src: '/media/join.jpg' }, undefined, { id: 'join' })])))
    expect(issuesOf(report, 'image-alt').map(issue => issue.nodeId)).toEqual(['join'])
  })

  it('checks a list\'s empty branch and its items', () => {
    const report = checkPage(inMain(each([el('img', { src: '/media/x.jpg' }, undefined, { id: 'item-image' })], [el('a', { href: '/new' }, [], { id: 'empty-link' })])))
    expect(issuesOf(report, 'image-alt').map(issue => issue.nodeId)).toEqual(['item-image'])
    expect(issuesOf(report, 'link-empty').map(issue => issue.nodeId)).toEqual(['empty-link'])
  })

  it('checks a component\'s branches per instance: only the branch an instance\'s property shows', () => {
    const components = { media: { nodes: [iff(prop('decorative'), [el('img', { src: '/media/x.jpg', alt: '' })], [el('img', { src: '/media/x.jpg' }, undefined, { id: 'described' })])] } }
    expect(rulesOf(checkPage({ page: inMain(use('media', { props: { decorative: lit(true) } })), components }))).toEqual([])
    expect(issuesOf(checkPage({ page: inMain(use('media', { props: { decorative: lit(false) } })), components }), 'image-alt').map(issue => issue.nodeId)).toEqual(['described'])
  })
})

/** A theme like today's default (0015): dark text on white. */
const theme = {
  colors: { primary: '#2563eb', primaryContrast: '#ffffff', secondary: '#64748b', accent: '#f59e0b', background: '#ffffff', surface: '#f8fafc', text: '#0f172a', muted: '#64748b', border: '#e2e8f0' },
  fonts: { heading: 'Inter, sans-serif', body: 'Inter, sans-serif', mono: 'monospace' },
  typeScale: { base: 1, ratio: 1.25 },
  spacingUnit: 0.25,
  radius: 8,
  containerWidth: 1200
}

describe('the theme as the default variables', () => {
  it('passes body text on the theme\'s colours, and finds the primary colour too light for text on the surface', () => {
    const styles = {
      ...themeStyleSheet(theme),
      classes: [
        { id: 'muted', name: 'Muted', rules: [{ declarations: { 'color': ref('color-accent'), 'background-color': ref('color-surface') } }] }
      ]
    }
    const report = checkPage({ page: inMain(el('p', {}, [txt('Body')]), el('p', {}, [txt('Accent', 'accent')], { classes: ['muted'] })), styles })
    expect(issuesOf(report, 'contrast').map(issue => issue.nodeId)).toEqual(['accent'])
    expect(issuesOf(report, 'contrast')[0]!.message).not.toContain('mode')
  })
})

describe('properties an instance leaves unset', () => {
  const components = {
    'button': { nodes: [el('button', { type: 'button' }, [txt(prop('label'))], { id: 'btn' })] },
    'figure': { nodes: [el('img', { src: '/media/dog.jpg', alt: prop('alt') }, undefined, { id: 'pic' })] },
    'icon-link': { nodes: [el('a', { 'href': '/search', 'aria-label': prop('label') }, [el('img', { src: '/media/search.svg', alt: '' })], { id: 'icon' })] },
    'heading': { nodes: [el('h2', {}, [txt(prop('title'))], { id: 'heading' })] },
    // A card that passes its own property on: unset on the page, unset two components down.
    'card': { nodes: [el('article', {}, [use('button', { props: { label: prop('cta') } }, 'card-button')])] }
  }

  it('checks a property neither set nor defaulted as empty: a label, an alt text, an aria-label, a title', () => {
    const report = checkPage({ page: inMain(use('button'), use('figure'), use('icon-link'), use('heading')), components })
    expect(issuesOf(report, 'button-empty')).toMatchObject([{ severity: 'error', nodeId: 'btn' }])
    expect(issuesOf(report, 'image-alt')).toMatchObject([{ severity: 'error', nodeId: 'pic' }])
    expect(issuesOf(report, 'link-name')).toMatchObject([{ severity: 'error', nodeId: 'icon' }])
    expect(issuesOf(report, 'heading-empty')).toMatchObject([{ severity: 'error', nodeId: 'heading' }])
  })

  it('follows an unset property through a component that passes it on', () => {
    const report = checkPage({ page: inMain(use('card', {}, 'card-1')), components })
    expect(issuesOf(report, 'button-empty')).toMatchObject([{ nodeId: 'btn', instances: [{ nodeId: 'card-1' }, { nodeId: 'card-button' }] }])
  })

  it('passes them when the instance sets them or the component has a default', () => {
    const label = { label: lit({ en: 'Search' }) }
    expect(rulesOf(checkPage({ page: inMain(use('button', { props: label }), use('figure', { props: { alt: lit({ en: 'A dog' }) } }), use('icon-link', { props: label }), use('heading', { props: { title: lit({ en: 'Plans' }) } })), components }))).toEqual([])
    const defaults = { label: { en: 'Go' }, alt: { en: 'A dog' }, title: { en: 'Plans' } }
    const withDefaults = Object.fromEntries(Object.entries(components).map(([name, component]) => [name, { ...component, entry: { defaults } }]))
    expect(rulesOf(checkPage({ page: inMain(use('button'), use('figure'), use('icon-link'), use('heading'), use('card')), components: withDefaults }))).toEqual([])
    // A binding the checker can't know (the entry's field) is still taken to show something.
    expect(rulesOf(checkPage({ page: inMain(use('button', { props: { label: entry('cta') } })), components }))).toEqual([])
  })
})

import type { ElementNode, TreeNode } from '@shadestack/tree'
import { describe, expect, it } from 'vitest'
import { checkAccessibility } from '../src/check.ts'
import { checkPage, each, el, embed, entry, iff, inMain, issuesOf, lit, prop, rulesOf, slot, tree, txt, use } from './testing/helpers.ts'

const IMAGE = { mediaId: '7d0c8d6e-3f3a-4c55-9a6e-0d6a8f1f2b3c' }
const img = (attributes: Record<string, unknown> = {}, id?: string) => el('img', { src: IMAGE, ...attributes } as never, undefined, id ? { id } : {})
const languages = { default: 'nl', others: ['en'] }

describe('images', () => {
  it('refuses an image without alt text', () => {
    const report = checkPage(inMain(img({}, 'photo')))
    expect(issuesOf(report, 'image-alt')).toMatchObject([{ severity: 'error', nodeId: 'photo' }])
    expect(issuesOf(report, 'image-alt')[0]!.message).toContain('mark it decorative')
  })

  it('passes alt text, and an empty alt as decorative', () => {
    expect(rulesOf(checkPage(inMain(img({ alt: 'A red bicycle against a wall' }))))).toEqual([])
    expect(rulesOf(checkPage(inMain(img({ alt: '' }))))).toEqual([])
  })

  it('passes a bound alt text it can\'t know', () => {
    expect(rulesOf(checkPage(inMain(img({ alt: entry('caption') }))))).toEqual([])
  })

  it('refuses an image without alt inside a component, pointing at the instance', () => {
    const report = checkPage({ page: inMain(use('avatar', {}, 'avatar-1')), components: { avatar: { nodes: [img({}, 'face')] } } })
    expect(issuesOf(report, 'image-alt')).toMatchObject([{ nodeId: 'face', component: 'avatar', instances: [{ nodeId: 'avatar-1', treeId: 'page-1' }] }])
  })

  it('reads an alt text from the property the instance sets, or the component\'s default', () => {
    const components = { figure: { nodes: [img({ alt: prop('alt') }, 'picture')] } }
    expect(issuesOf(checkPage({ page: inMain(use('figure', { props: { alt: lit({ en: 'A dog' }) } })), components }), 'image-alt-text')).toEqual([])
    const file = checkPage({ page: inMain(use('figure', { props: { alt: lit({ en: 'IMG_2041.jpg' }) } })), components })
    expect(issuesOf(file, 'image-alt-text')).toMatchObject([{ severity: 'warning', nodeId: 'picture' }])
    const fromDefault = checkPage({ page: inMain(use('figure')), components: { figure: { ...components.figure, entry: { defaults: { alt: { en: 'photo.png' } } } } } })
    expect(issuesOf(fromDefault, 'image-alt-text')).toHaveLength(1)
  })

  it('warns about alt texts that name the file or say only "image"', () => {
    for (const alt of ['IMG_2041.jpg', 'header.webp', 'DSC01234', 'image', 'Foto 3', 'logo']) {
      expect(issuesOf(checkPage(inMain(img({ alt }))), 'image-alt-text'), alt).toHaveLength(1)
    }
    expect(issuesOf(checkPage(inMain(img({ alt: 'The SHADE logo' }))), 'image-alt-text')).toEqual([])
  })

  it('warns about an image decorative in one language and described in another', () => {
    const report = checkPage({ page: [el('main', {}, [el('h1', {}, [txt({ nl: 'Titel' })]), el('img', { src: IMAGE, alt: lit({ nl: 'Een fiets', en: '' }) } as never)])], languages })
    expect(issuesOf(report, 'image-alt-language')).toMatchObject([{ language: 'en', severity: 'warning' }])
  })

  it('warns about a video without captions', () => {
    const video = (children: Parameters<typeof el>[2]) => el('video', { controls: true }, children, { id: 'video' })
    expect(issuesOf(checkPage(inMain(video([el('source', { src: '/media/film.mp4' })]))), 'media-captions')).toMatchObject([{ nodeId: 'video' }])
    expect(issuesOf(checkPage(inMain(video([el('track', { src: '/media/film.vtt', kind: 'captions' })]))), 'media-captions')).toEqual([])
    // Captions from the media library count; a captions track without a file does not.
    expect(issuesOf(checkPage(inMain(video([el('track', { src: { mediaId: '11111111-1111-4111-8111-111111111111' }, kind: 'captions' } as never)]))), 'media-captions')).toEqual([])
    expect(issuesOf(checkPage(inMain(video([el('track', { kind: 'captions' })]))), 'media-captions')).toMatchObject([{ nodeId: 'video' }])
  })
})

describe('links and buttons', () => {
  it('refuses an empty link and an empty button', () => {
    const report = checkPage(inMain(el('p', {}, [el('a', { href: '/about' }, [], { id: 'link' })]), el('button', { type: 'button' }, [], { id: 'button' })))
    expect(issuesOf(report, 'link-empty')).toMatchObject([{ severity: 'error', nodeId: 'link' }])
    expect(issuesOf(report, 'button-empty')).toMatchObject([{ severity: 'error', nodeId: 'button' }])
  })

  it('refuses a link whose only content is an image without a name', () => {
    const decorative = checkPage(inMain(el('a', { href: '/' }, [img({ alt: '' })], { id: 'home' })))
    expect(issuesOf(decorative, 'link-name')).toMatchObject([{ nodeId: 'home' }])
    const hidden = checkPage(inMain(el('button', { type: 'button' }, [el('span', { 'aria-hidden': 'true' }, [txt('×')])], { id: 'close' })))
    expect(issuesOf(hidden, 'button-name')).toMatchObject([{ nodeId: 'close' }])
  })

  it('takes a name from text, an image\'s alt text, aria-label, aria-labelledby and title', () => {
    const named = [
      el('a', { href: '/a' }, [txt('About us')]),
      el('a', { href: '/' }, [img({ alt: 'Home' })]),
      el('a', { 'href': '/c', 'aria-label': 'Contact' }, [img({ alt: '' })]),
      el('button', { 'type': 'button', 'aria-labelledby': 'close-label' }, [el('span', { 'aria-hidden': 'true' }, [txt('×')])]),
      el('span', { id: 'close-label' }, [txt('Close')]),
      el('a', { href: '/d', title: 'Downloads' }, [img({ alt: '' })]),
      el('a', { href: '/e' }, [txt(entry('title'))])
    ]
    expect(rulesOf(checkPage(inMain(el('div', {}, named))))).toEqual([])
  })

  it('refuses a link that is empty in some branches', () => {
    const report = checkPage(inMain(el('a', { href: '/x' }, [iff(entry('featured'), [txt('Featured')])], { id: 'maybe' })))
    expect(issuesOf(report, 'link-name')).toMatchObject([{ nodeId: 'maybe' }])
    expect(issuesOf(report, 'link-name')[0]!.message).toContain('some branches')
    // An Each without an empty branch may render nothing.
    expect(issuesOf(checkPage(inMain(el('a', { href: '/x' }, [each([txt(entry('name'))])]))), 'link-name')).toHaveLength(1)
    expect(issuesOf(checkPage(inMain(el('a', { href: '/x' }, [iff(entry('featured'), [txt('A')], [txt('B')])]))), 'link-name')).toEqual([])
  })

  it('reads a link\'s name through a component\'s slot and properties', () => {
    const components = {
      'button': { nodes: [el('button', { type: 'button' }, [slot('label')], { id: 'inner' })] },
      'icon-link': { nodes: [el('a', { 'href': '/x', 'aria-label': prop('label') }, [img({ alt: '' })], { id: 'icon' })] }
    }
    const empty = checkPage({ page: inMain(use('button', {}, 'save')), components })
    expect(issuesOf(empty, 'button-empty')).toMatchObject([{ nodeId: 'inner', component: 'button', instances: [{ nodeId: 'save' }] }])
    expect(rulesOf(checkPage({ page: inMain(use('button', { slots: { label: [txt('Save')] } })), components }))).toEqual([])
    const noLabel = checkPage({ page: inMain(use('icon-link', { props: { label: lit({ en: ' ' }) } })), components })
    expect(issuesOf(noLabel, 'link-name')).toMatchObject([{ nodeId: 'icon' }])
    expect(rulesOf(checkPage({ page: inMain(use('icon-link', { props: { label: lit({ en: 'Search' }) } })), components }))).toEqual([])
  })

  it('names input buttons by their value, with the browser\'s own name for submit and reset', () => {
    expect(rulesOf(checkPage(inMain(el('form', {}, [el('input', { type: 'submit' })]))))).toEqual([])
    expect(rulesOf(checkPage(inMain(el('form', {}, [el('input', { type: 'button', value: 'Send' })]))))).toEqual([])
    expect(issuesOf(checkPage(inMain(el('form', {}, [el('input', { type: 'button' }, undefined, { id: 'x' })]))), 'button-empty')).toMatchObject([{ nodeId: 'x' }])
    expect(issuesOf(checkPage(inMain(el('form', {}, [el('input', { type: 'submit', value: '' }, undefined, { id: 'y' })]))), 'button-name')).toMatchObject([{ nodeId: 'y' }])
  })

  it('checks a summary as a button', () => {
    const report = checkPage(inMain(el('details', {}, [el('summary', {}, [], { id: 'summary' }), el('p', {}, [txt('More')])])))
    expect(issuesOf(report, 'button-empty')).toMatchObject([{ nodeId: 'summary' }])
  })

  it('checks every language: a link empty in English only is reported for English', () => {
    const report = checkPage({ page: [el('main', {}, [el('h1', {}, [txt({ nl: 'Titel' })]), el('a', { href: '/' }, [txt({ nl: 'Home', en: '' })], { id: 'home' })])], languages })
    expect(issuesOf(report, 'link-name')).toMatchObject([{ nodeId: 'home', language: 'en' }])
  })
})

describe('form fields', () => {
  it('refuses a field without a label, and says a placeholder is not one', () => {
    const report = checkPage(inMain(el('form', {}, [el('input', { name: 'email', placeholder: 'Email' }, undefined, { id: 'email' })])))
    expect(issuesOf(report, 'form-label')).toMatchObject([{ severity: 'error', nodeId: 'email' }])
    expect(issuesOf(report, 'form-label')[0]!.message).toContain('A placeholder is not a label')
  })

  it('passes a field in a label with text, one a label points at, and aria-label', () => {
    const fields = el('form', {}, [
      el('label', {}, [txt('Name'), el('input', { name: 'fullName' })]),
      el('label', { for: 'email' }, [txt('Email')]),
      el('input', { name: 'mail', id: 'email', type: 'email' }),
      el('select', { 'name': 'country', 'aria-label': 'Country' }, [el('option', { value: 'nl' }, [txt('Netherlands')])]),
      el('textarea', { name: 'message', title: 'Your message' }),
      el('input', { type: 'hidden', name: 'token', value: 'x' })
    ])
    expect(rulesOf(checkPage(inMain(fields)))).toEqual([])
  })

  it('refuses a label without text, and a label in some branches only', () => {
    const empty = checkPage(inMain(el('form', {}, [el('label', {}, [el('input', { name: 'q' }, undefined, { id: 'q' })])])))
    expect(issuesOf(empty, 'form-label')).toMatchObject([{ nodeId: 'q' }])
    const maybe = checkPage(inMain(el('form', {}, [el('label', {}, [iff(entry('x'), [txt('Search')]), el('input', { name: 'q' })])])))
    expect(issuesOf(maybe, 'form-label')[0]!.message).toContain('only in some branches')
  })

  it('finds the label of a field inside a component, by its for', () => {
    const components = { field: { nodes: [el('div', {}, [el('label', { for: 'f-email' }, [txt('Email')]), el('input', { name: 'mail', id: 'f-email' })])] } }
    expect(rulesOf(checkPage({ page: inMain(el('form', {}, [use('field')])), components }))).toEqual([])
  })
})

describe('aria-hidden', () => {
  it('refuses focusable content hidden from screen readers', () => {
    const report = checkPage(inMain(el('div', { 'aria-hidden': 'true' }, [el('a', { href: '/x' }, [txt('Hidden link')])], { id: 'hidden' })))
    expect(issuesOf(report, 'aria-hidden-focus')).toMatchObject([{ severity: 'error', nodeId: 'hidden' }])
    // Its links are not also reported for their names.
    expect(rulesOf(report)).toEqual(['aria-hidden-focus'])
  })

  it('passes hidden decoration, and a hidden element whose link is out of the tab order', () => {
    expect(rulesOf(checkPage(inMain(el('p', {}, [el('span', { 'aria-hidden': 'true' }, [txt('★')]), txt('Rated')]))))).toEqual([])
    expect(rulesOf(checkPage(inMain(el('div', { 'aria-hidden': 'true' }, [el('a', { href: '/x', tabindex: -1 }, [txt('Skip')])]))))).toEqual([])
  })

  it('looks into components inside hidden content', () => {
    const report = checkPage({
      page: inMain(el('div', { 'aria-hidden': 'true' }, [use('button')], { id: 'decor' })),
      components: { button: { nodes: [el('button', { type: 'button' }, [txt('Go')])] } }
    })
    expect(issuesOf(report, 'aria-hidden-focus')).toMatchObject([{ nodeId: 'decor' }])
  })
})

describe('what the checker can\'t see into', () => {
  it('warns about every embed, without blocking', () => {
    const report = checkPage(inMain(embed('<iframe src="https://maps.example/embed" title="Map"></iframe>', 'map')))
    expect(report.errors).toEqual([])
    expect(issuesOf(report, 'embed-unchecked')).toMatchObject([{ severity: 'warning', nodeId: 'map' }])
  })

  it('lets a code component through as content it can\'t read, with a warning, only when the library marks it', () => {
    const page = inMain(el('button', { type: 'button' }, [use('code-icon', {}, 'icon-1')]))
    const report = checkPage({ page, components: { 'code-icon': { nodes: [], entry: { tree: undefined, code: true } } } })
    // A code component counts as content, so the button isn't empty; it is reviewed in its frontend's repository.
    expect(report.errors).toEqual([])
    expect(issuesOf(report, 'code-component-unchecked')).toMatchObject([{ severity: 'warning', nodeId: 'icon-1' }])
  })

  it('refuses a library entry without a tree that isn\'t marked as a code component, and one that is both', () => {
    // A record that lost its tree, or a lookup that gives {}, fails closed instead of passing unseen.
    for (const entry of [{ tree: undefined }, { tree: undefined, code: false }, { tree: undefined, code: 'yes' as never }]) {
      const report = checkPage({ page: inMain(el('p', {}, [use('card')])), components: { card: { nodes: [], entry } } })
      expect(issuesOf(report, 'component-missing'), JSON.stringify(entry)).toMatchObject([{ severity: 'error' }])
    }
    const lookup = checkAccessibility({ page: { id: 'page-1', tree: tree(use('card')) }, components: () => ({}) })
    expect(lookup.errors.map(issue => issue.rule)).toEqual(['component-missing'])
    const both = checkPage({ page: inMain(el('p', {}, [use('card')])), components: { card: { nodes: [txt('Card')], entry: { code: true } } } })
    expect(issuesOf(both, 'component-missing')[0]!.message).toContain('one or the other')
  })
})

describe('what answers a click', () => {
  const client = (children: TreeNode[]): TreeNode => ({ id: 'island', type: 'island', render: 'client', state: { open: { type: 'boolean', initial: lit(false) } }, children })
  const onClick = (element: ElementNode, on: 'click' | 'keydown' = 'click'): ElementNode => ({ ...element, events: [{ on, actions: [{ action: 'toggleState', state: 'open' }] }] })

  it('refuses an <a> without an href that answers a click or a key: a keyboard can\'t reach it', () => {
    for (const on of ['click', 'keydown'] as const) {
      const report = checkPage(inMain(client([el('p', {}, [onClick(el('a', {}, [txt('Open menu')], { id: 'fake' }), on)])])))
      expect(issuesOf(report, 'control-keyboard'), on).toMatchObject([{ severity: 'error', nodeId: 'fake' }])
      expect(issuesOf(report, 'control-keyboard')[0]!.message).toContain('make it a <button>')
    }
  })

  it('names such an <a> as a button', () => {
    const report = checkPage(inMain(client([el('p', {}, [onClick(el('a', {}, [], { id: 'empty' }))])])))
    expect(rulesOf(report)).toEqual(['button-empty', 'control-keyboard'])
  })

  it('passes a button and a link with an href that answer a click', () => {
    const report = checkPage(inMain(client([onClick(el('button', { type: 'button' }, [txt('Open')])), el('p', {}, [onClick(el('a', { href: '/menu' }, [txt('Menu')]))])])))
    expect(rulesOf(report)).toEqual([])
  })
})

describe('SHADE\'s widgets', () => {
  it('checks what the page puts in a widget, trusting its own markup', () => {
    // An empty link in a navigation's items, inside a disclosure, is still an empty link.
    const menu = (link: TreeNode) => use('shade:navigation', { slots: { items: [use('shade:disclosure', { props: { summary: lit({ en: 'More' }) }, slots: { content: [el('ul', {}, [el('li', {}, [link])])] } })] } })
    expect(rulesOf(checkPage(inMain(menu(el('a', { href: '/about' }, [txt('About us')])))))).toEqual([])
    expect(issuesOf(checkPage(inMain(menu(el('a', { href: '/about' }, [], { id: 'empty' })))), 'link-empty')).toMatchObject([{ nodeId: 'empty' }])
  })

  it('takes a labelled icon as a link\'s name, and an unlabelled one as nothing', () => {
    const report = (icon: TreeNode) => checkPage(inMain(el('a', { href: 'https://github.com/shadehq-dev' }, [icon], { id: 'social' })))
    expect(rulesOf(report(use('shade:icon', { props: { name: lit('github'), label: lit({ en: 'GitHub' }) } })))).toEqual([])
    expect(issuesOf(report(use('shade:icon', { props: { name: lit('github') } })), 'link-empty')).toMatchObject([{ nodeId: 'social' }])
  })

  it('reads this year as text', () => {
    expect(rulesOf(checkPage(inMain(el('a', { href: '/' }, [use('shade:year')]))))).toEqual([])
  })

  it('refuses a widget SHADE doesn\'t have', () => {
    expect(rulesOf(checkPage({ page: inMain(use('shade:carousel')), unchecked: true }))).toContain('component-missing')
  })
})

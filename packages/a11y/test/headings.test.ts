import { describe, expect, it } from 'vitest'
import { checkPage, each, el, entry, iff, issuesOf, lit, prop, slot, txt, use } from './testing/helpers.ts'

const h = (level: number, text: string, id?: string) => el(`h${level}`, {}, [txt(text)], id ? { id } : {})
const main = (...nodes: Parameters<typeof el>[2] & object) => [el('main', {}, nodes)]

describe('heading order', () => {
  it('passes levels that go down one at a time and back up any number', () => {
    const report = checkPage(main(h(1, 'Title'), h(2, 'Part'), h(3, 'Detail'), h(2, 'Next part'), h(3, 'More'), h(4, 'Most'), h(2, 'Last')))
    expect(issuesOf(report, 'heading-order')).toEqual([])
  })

  it('warns about a skipped level, pointing at the heading that skips, and still publishes (decision 0016)', () => {
    const report = checkPage(main(h(1, 'Title'), h(2, 'Part'), h(4, 'Detail', 'skips')))
    const [issue] = issuesOf(report, 'heading-order')
    expect(issue).toMatchObject({ severity: 'warning', nodeId: 'skips', treeId: 'page-1', instances: [] })
    expect(report.errors).toEqual([])
    expect(issue!.message).toContain('after an <h2>')
    expect(issue!.message).toContain('Use <h3>')
  })

  it('lets the first heading have any level (the layout may hold the ones before it)', () => {
    expect(issuesOf(checkPage(main(h(3, 'Aside'), h(1, 'Title'))), 'heading-order')).toEqual([])
  })

  it('checks every branch of an If: an h4 after a branch that has no h3', () => {
    const report = checkPage(main(h(1, 'Title'), h(2, 'Part'), iff(entry('featured'), [h(3, 'Featured')]), h(4, 'Detail', 'detail')))
    const [issue] = issuesOf(report, 'heading-order')
    expect(issue).toMatchObject({ nodeId: 'detail' })
    expect(issue!.message).toContain('after an <h2>')
  })

  it('passes when both branches of an If lead to a level the next heading follows', () => {
    const report = checkPage(main(h(1, 'Title'), iff(entry('featured'), [h(2, 'A')], [h(2, 'B')]), h(3, 'Detail')))
    expect(issuesOf(report, 'heading-order')).toEqual([])
  })

  it('checks inside the branch: a skip in the else is found too', () => {
    const report = checkPage(main(h(1, 'Title'), iff(entry('featured'), [h(2, 'A')], [h(3, 'B', 'b')])))
    expect(issuesOf(report, 'heading-order').map(issue => issue.nodeId)).toEqual(['b'])
  })

  it('takes only the branch a known condition shows', () => {
    const report = checkPage(main(h(1, 'Title'), iff(lit(false), [h(2, 'Never')]), h(3, 'Detail', 'detail')))
    expect(issuesOf(report, 'heading-order').map(issue => issue.nodeId)).toEqual(['detail'])
    expect(issuesOf(checkPage(main(h(1, 'Title'), iff(lit(true), [h(2, 'Always')]), h(3, 'Detail'))), 'heading-order')).toEqual([])
  })

  it('checks an Each\'s items repeated: the heading after one item comes before the next one\'s', () => {
    // Item: h3 then h5: the second item's h3 follows an h5 (fine), but h5 after h3 skips.
    const report = checkPage(main(h(1, 'Title'), h(2, 'List'), each([h(3, 'Item'), h(5, 'Deep', 'deep')])))
    expect(issuesOf(report, 'heading-order').map(issue => issue.nodeId)).toEqual(['deep'])
  })

  it('checks the heading after an Each with its empty branch too', () => {
    const report = checkPage(main(h(1, 'Title'), each([h(2, 'Item')], [txt('Nothing yet')]), h(3, 'After', 'after')))
    // After the items an h2 came last (h3 fine); with no items the h1 did (h3 skips).
    expect(issuesOf(report, 'heading-order').map(issue => issue.nodeId)).toEqual(['after'])
  })

  it('reads headings inside components, in the order the page renders them', () => {
    const report = checkPage({
      page: main(h(1, 'Title'), use('card', {}, 'card-1')),
      components: { card: { nodes: [el('article', {}, [h(3, 'Card title', 'card-title')])] } }
    })
    const [issue] = issuesOf(report, 'heading-order')
    expect(issue).toMatchObject({ nodeId: 'card-title', component: 'card', treeId: 'card', instances: [{ treeId: 'page-1', nodeId: 'card-1', component: 'card' }] })
  })

  it('reads a slot\'s content where the slot stands, as the outer tree\'s node', () => {
    const report = checkPage({
      page: main(h(1, 'Title'), use('section', { slots: { body: [h(4, 'Inside', 'inside')] } })),
      components: { section: { nodes: [el('section', {}, [h(2, 'Section'), slot('body')])] } }
    })
    const [issue] = issuesOf(report, 'heading-order')
    expect(issue).toMatchObject({ nodeId: 'inside', treeId: 'page-1', instances: [] })
    expect(issue!.message).toContain('after an <h2>')
  })

  it('checks a component\'s If on a property the instance sets', () => {
    const components = { teaser: { nodes: [iff(prop('big'), [el('h2', {}, [txt('Big')])], [el('h4', {}, [txt('Small')], { id: 'small' })])] } }
    const big = checkPage({ page: main(h(1, 'Title'), use('teaser', { props: { big: lit(true) } })), components })
    expect(issuesOf(big, 'heading-order')).toEqual([])
    const small = checkPage({ page: main(h(1, 'Title'), use('teaser', { props: { big: lit(false) } })), components })
    expect(issuesOf(small, 'heading-order').map(issue => issue.nodeId)).toEqual(['small'])
    // Not set: both branches.
    expect(issuesOf(checkPage({ page: main(h(1, 'Title'), use('teaser')), components }), 'heading-order').map(issue => issue.nodeId)).toEqual(['small'])
  })
})

describe('one h1 per page', () => {
  it('warns about a second h1, across components, and still publishes (decision 0016)', () => {
    const report = checkPage({
      page: main(h(1, 'Title', 'first'), use('hero', {}, 'hero-1')),
      components: { hero: { nodes: [el('section', {}, [h(1, 'Hero', 'hero-title')])] } }
    })
    const [issue] = issuesOf(report, 'heading-one')
    expect(issue).toMatchObject({ severity: 'warning', nodeId: 'hero-title', component: 'hero', related: [{ nodeId: 'first', treeId: 'page-1' }] })
    expect(report.errors).toEqual([])
  })

  it('refuses an h1 in a component used twice', () => {
    const report = checkPage({
      page: main(use('hero', {}, 'a'), use('hero', {}, 'b')),
      components: { hero: { nodes: [el('h1', {}, [txt('Hero')], { id: 'hero-title' })] } }
    })
    expect(issuesOf(report, 'heading-one')).toMatchObject([{ nodeId: 'hero-title', instances: [{ nodeId: 'b' }] }])
  })

  it('allows an h1 in each branch of one If, but not in two Ifs that may both show', () => {
    expect(issuesOf(checkPage(main(iff(entry('featured'), [h(1, 'A')], [h(1, 'B')]))), 'heading-one')).toEqual([])
    const report = checkPage(main(iff(entry('featured'), [h(1, 'A')]), iff(entry('other'), [h(1, 'B', 'b')])))
    expect(issuesOf(report, 'heading-one').map(issue => issue.nodeId)).toEqual(['b'])
    expect(issuesOf(report, 'heading-one')[0]!.message).toContain('one If and its Else')
  })

  it('refuses an h1 that repeats with a list\'s items, even inside a branch of an If in the list', () => {
    expect(issuesOf(checkPage(main(each([h(1, 'Item', 'item')]))), 'heading-one').map(issue => issue.nodeId)).toEqual(['item'])
    // In different items the If takes different branches, so both h1s can show.
    const report = checkPage(main(each([iff(entry('x'), [h(1, 'A', 'a')], [h(1, 'B', 'b')])])))
    expect(issuesOf(report, 'heading-one').map(issue => issue.nodeId)).toEqual(['a', 'b'])
  })

  it('warns when the page has no h1, or one only in some branches', () => {
    expect(issuesOf(checkPage(main(h(2, 'Part'))), 'heading-missing')).toMatchObject([{ severity: 'warning' }])
    expect(issuesOf(checkPage(main(iff(entry('x'), [h(1, 'A')]))), 'heading-missing')[0]!.message).toContain('only in some branches')
    expect(issuesOf(checkPage(main(h(1, 'A'))), 'heading-missing')).toEqual([])
  })

  it('counts the layout\'s h1 with the page\'s', () => {
    const report = checkPage({ page: [h(1, 'Page', 'page-h1')], layout: { before: [[el('header', {}, [h(1, 'Site', 'site-h1')])]], main: true } })
    expect(issuesOf(report, 'heading-one')).toMatchObject([{ nodeId: 'page-h1', related: [{ treeId: 'before-0', nodeId: 'site-h1' }] }])
  })
})

describe('empty headings', () => {
  it('refuses a heading without text, and one empty in a branch', () => {
    expect(issuesOf(checkPage(main(h(1, 'T'), el('h2', {}, [], { id: 'empty' }))), 'heading-empty')).toMatchObject([{ severity: 'error', nodeId: 'empty' }])
    expect(issuesOf(checkPage(main(h(1, 'T'), el('h2', {}, [txt('  ')]))), 'heading-empty')).toHaveLength(1)
    const branch = checkPage(main(h(1, 'T'), el('h2', {}, [iff(entry('x'), [txt('Sometimes')])])))
    expect(issuesOf(branch, 'heading-empty')[0]!.message).toContain('in some branches')
  })

  it('takes a bound text as text, and a component property the instance leaves empty as none', () => {
    expect(issuesOf(checkPage(main(h(1, 'T'), el('h2', {}, [txt(entry('title'))]))), 'heading-empty')).toEqual([])
    const components = { titled: { nodes: [el('h2', {}, [txt(prop('title'))], { id: 'title' })] } }
    const empty = checkPage({ page: main(h(1, 'T'), use('titled', { props: { title: lit({ en: '' }) } })), components })
    expect(issuesOf(empty, 'heading-empty')).toMatchObject([{ nodeId: 'title', component: 'titled' }])
    expect(issuesOf(checkPage({ page: main(h(1, 'T'), use('titled', { props: { title: lit({ en: 'Hello' }) } })), components }), 'heading-empty')).toEqual([])
  })

  it('checks each language: a heading empty in one language is reported for that language', () => {
    const report = checkPage({ page: main(el('h1', {}, [txt({ nl: 'Titel', en: 'Title' })]), el('h2', {}, [txt({ nl: 'Hallo', en: '' })])), languages: { default: 'nl', others: ['en'] } })
    expect(issuesOf(report, 'heading-empty')).toMatchObject([{ language: 'en' }])
  })
})

import { validateTree } from '@shadestack/tree'
import { describe, expect, it } from 'vitest'
import { checkPage, each, el, entry, iff, inMain, interfaces, issuesOf, rulesOf, slot, tree, txt, use, type TestComponent } from './testing/helpers.ts'

const summary = (text = 'More', id?: string) => el('summary', {}, [txt(text)], id ? { id } : {})

describe('what must come first', () => {
  it('passes a details element with its summary first', () => {
    expect(rulesOf(checkPage(inMain(el('details', {}, [summary(), el('p', {}, [txt('Body')])]))))).toEqual([])
  })

  it('warns about a summary after other content, pointing at the summary (decision 0016)', () => {
    const report = checkPage(inMain(el('details', {}, [el('p', {}, [txt('Body')]), summary('More', 'late')])))
    expect(issuesOf(report, 'summary-first')).toMatchObject([{ severity: 'warning', nodeId: 'late' }])
    expect(report.errors).toEqual([])
  })

  it('refuses text before the summary, but not spaces', () => {
    expect(issuesOf(checkPage(inMain(el('details', {}, [txt('Hello'), summary()]))), 'summary-first')).toHaveLength(1)
    expect(issuesOf(checkPage(inMain(el('details', {}, [txt('   '), summary()]))), 'summary-first')).toEqual([])
  })

  it('checks every branch: an If before the summary that may show something breaks it', () => {
    const report = checkPage(inMain(el('details', {}, [iff(entry('x'), [el('p', {}, [txt('Note')])]), summary('More', 's')])))
    expect(issuesOf(report, 'summary-first').map(issue => issue.nodeId)).toEqual(['s'])
    // A summary in both branches is first either way.
    expect(issuesOf(checkPage(inMain(el('details', {}, [iff(entry('x'), [summary('A')], [summary('B')]), el('p', {}, [txt('Body')])]))), 'summary-first')).toEqual([])
  })

  it('refuses a second summary, and one that repeats with a list', () => {
    expect(issuesOf(checkPage(inMain(el('details', {}, [summary('A'), summary('B', 'second')]))), 'summary-first')).toMatchObject([{ nodeId: 'second' }])
    expect(issuesOf(checkPage(inMain(el('details', {}, [each([summary('A', 'item')])]))), 'summary-first').map(issue => issue.nodeId)).toContain('item')
  })

  it('sees through components: a summary from a slot, behind the component\'s own content', () => {
    const components = { disclosure: { nodes: [el('details', {}, [el('p', {}, [txt('Intro')]), slot('title')], { id: 'details' })] } }
    const report = checkPage({ page: inMain(use('disclosure', { slots: { title: [summary('Open', 'title')] } })), components })
    expect(issuesOf(report, 'summary-first')).toMatchObject([{ nodeId: 'title', treeId: 'page-1' }])
  })

  it('warns about a details element without a summary', () => {
    expect(issuesOf(checkPage(inMain(el('details', {}, [el('p', {}, [txt('Body')])], { id: 'd' }))), 'details-summary')).toMatchObject([{ severity: 'warning', nodeId: 'd' }])
  })

  it('checks a fieldset\'s legend and a table\'s caption the same way', () => {
    const legendLate = el('fieldset', {}, [el('label', {}, [txt('Name'), el('input', { name: 'fullName' })]), el('legend', {}, [txt('You')], { id: 'legend' })])
    expect(issuesOf(checkPage(inMain(el('form', {}, [legendLate]))), 'legend-first')).toMatchObject([{ nodeId: 'legend' }])
    const noLegend = el('fieldset', {}, [el('label', {}, [txt('Name'), el('input', { name: 'fullName' })])], { id: 'group' })
    expect(issuesOf(checkPage(inMain(el('form', {}, [noLegend]))), 'fieldset-legend')).toMatchObject([{ severity: 'warning', nodeId: 'group' }])
    const row = el('tbody', {}, [el('tr', {}, [el('td', {}, [txt('1')])])])
    expect(issuesOf(checkPage(inMain(el('table', {}, [row, el('caption', {}, [txt('Scores')], { id: 'caption' })]))), 'caption-first')).toMatchObject([{ nodeId: 'caption' }])
    expect(rulesOf(checkPage(inMain(el('table', {}, [el('caption', {}, [txt('Scores')]), row]))))).toEqual([])
    // A table without a caption is fine.
    expect(rulesOf(checkPage(inMain(el('table', {}, [row]))))).toEqual([])
  })
})

describe('ids', () => {
  it('refuses an id used twice on the page', () => {
    const report = checkPage(inMain(el('p', { id: 'intro' }, [txt('A')], { id: 'first' }), el('p', { id: 'intro' }, [txt('B')], { id: 'second' })))
    expect(issuesOf(report, 'duplicate-id')).toMatchObject([{ severity: 'error', nodeId: 'second', related: [{ nodeId: 'first' }] }])
  })

  it('refuses an id in a component used twice, and one that repeats with a list\'s items', () => {
    const components = { field: { nodes: [el('div', { id: 'search' }, [txt('x')], { id: 'box' })] } }
    const twice = checkPage({ page: inMain(use('field', {}, 'one'), use('field', {}, 'two')), components })
    expect(issuesOf(twice, 'duplicate-id')).toMatchObject([{ nodeId: 'box', component: 'field', instances: [{ nodeId: 'two' }] }])
    expect(issuesOf(twice, 'duplicate-id')[0]!.message).toContain('a component used more than once')
    expect(issuesOf(checkPage(inMain(each([el('p', { id: 'row' }, [txt('x')], { id: 'row-p' })]))), 'duplicate-id')).toMatchObject([{ nodeId: 'row-p' }])
  })

  it('refuses an id in the layout that the page uses too', () => {
    const report = checkPage({ page: inMain(el('div', { id: 'menu' }, [txt('x')], { id: 'page-menu' })), layout: { before: [[el('div', { id: 'menu' }, [txt('y')], { id: 'layout-menu' })]] } })
    expect(issuesOf(report, 'duplicate-id')).toMatchObject([{ nodeId: 'page-menu', treeId: 'page-1', related: [{ treeId: 'before-0', nodeId: 'layout-menu' }] }])
  })

  it('refuses an id the frontend\'s layout keeps for itself, such as its skip link\'s target (UI review 6b)', () => {
    const report = checkPage({ page: inMain(el('section', { id: 'content' }, [txt('x')], { id: 'anchor' })), reservedIds: ['content'] })
    expect(issuesOf(report, 'duplicate-id')).toMatchObject([{ severity: 'error', nodeId: 'anchor' }])
    expect(issuesOf(report, 'duplicate-id')[0]!.message).toContain('already the layout\'s')
    expect(issuesOf(checkPage({ page: inMain(el('section', { id: 'contact' }, [txt('x')])), reservedIds: ['content'] }), 'duplicate-id')).toEqual([])
    expect(rulesOf(checkPage({ page: inMain(el('p', {}, [txt('x')])), reservedIds: ['a b'] as never, unchecked: true }))).toContain('input')
  })

  it('allows the same id in the two branches of one If', () => {
    expect(issuesOf(checkPage(inMain(iff(entry('x'), [el('p', { id: 'note' }, [txt('A')])], [el('p', { id: 'note' }, [txt('B')])]))), 'duplicate-id')).toEqual([])
  })

  it('refuses references to ids that are not on the page', () => {
    const report = checkPage(inMain(
      el('p', { 'aria-describedby': 'help' }, [txt('x')], { id: 'described' }),
      el('form', {}, [el('label', { for: 'nowhere' }, [txt('Name')], { id: 'label' }), el('input', { 'name': 'fullName', 'aria-label': 'Name' })])
    ))
    expect(issuesOf(report, 'id-reference')).toMatchObject([{ nodeId: 'described' }, { nodeId: 'label' }])
    expect(rulesOf(checkPage(inMain(el('p', { 'aria-describedby': 'help' }, [txt('x')]), el('p', { id: 'help' }, [txt('Help')]))))).toEqual([])
  })

  it('refuses a reference whose only targets are in a branch that never shows with it', () => {
    // If x then the label (and a button named by a span), else the field and the span: never on the page together.
    const report = checkPage(inMain(el('form', {}, [iff(entry('x'), [
      el('label', { for: 'email' }, [txt('Email')], { id: 'label' }),
      el('button', { 'type': 'button', 'aria-labelledby': 'send-label' }, [], { id: 'button' })
    ], [
      el('input', { id: 'email', name: 'email', type: 'email' }),
      el('span', { id: 'send-label' }, [txt('Send')])
    ])])))
    expect(issuesOf(report, 'id-reference')).toMatchObject([{ nodeId: 'label' }, { nodeId: 'button' }])
    expect(issuesOf(report, 'id-reference')[0]!.message).toContain('only in a branch that never shows with this element')
    // The button gets no name from a span that never shows with it.
    expect(issuesOf(report, 'button-empty')).toMatchObject([{ nodeId: 'button' }])
    // A target in a branch that can show with it (or outside the If) is found.
    const together = checkPage(inMain(el('form', {}, [iff(entry('x'), [el('label', { for: 'email' }, [txt('Email')])]), el('input', { id: 'email', name: 'email', type: 'email' })])))
    expect(issuesOf(together, 'id-reference')).toEqual([])
  })
})

describe('landmarks', () => {
  it('warns about a second main, and about none (decision 0016)', () => {
    const report = checkPage([el('main', {}, [el('h1', {}, [txt('A')])]), el('main', {}, [], { id: 'second' })])
    expect(issuesOf(report, 'main-one')).toMatchObject([{ severity: 'warning', nodeId: 'second' }])
    expect(report.errors).toEqual([])
    const none = checkPage([el('h1', {}, [txt('A')])])
    expect(issuesOf(none, 'main-missing')).toMatchObject([{ severity: 'warning' }])
    expect(issuesOf(none, 'main-missing')[0]!.message).toContain('unless the layout adds one')
  })

  it('refuses a main in a page the layout already puts in main', () => {
    const report = checkPage({ page: [el('main', {}, [el('h1', {}, [txt('A')])], { id: 'own' })], layout: { main: true } })
    expect(issuesOf(report, 'main-one')).toMatchObject([{ nodeId: 'own' }])
    expect(issuesOf(report, 'main-one')[0]!.message).toContain('layout already')
    expect(rulesOf(checkPage({ page: [el('h1', {}, [txt('A')])], layout: { main: true } }), { keep: ['main-missing'] })).toEqual([])
  })

  it('counts a main inside a component', () => {
    const report = checkPage({ page: [el('main', {}, [el('h1', {}, [txt('A')])]), use('shell', {}, 'shell')], components: { shell: { nodes: [el('main', {}, [txt('x')], { id: 'inner' })] } } })
    expect(issuesOf(report, 'main-one')).toMatchObject([{ nodeId: 'inner', instances: [{ nodeId: 'shell' }] }])
  })

  it('asks for a label on each nav when there is more than one, as a warning (decision 0016)', () => {
    const one = checkPage(inMain(el('nav', {}, [el('a', { href: '/' }, [txt('Home')])])))
    expect(issuesOf(one, 'nav-label')).toEqual([])
    const two = checkPage({
      page: inMain(el('nav', { 'aria-label': 'Main' }, [el('a', { href: '/' }, [txt('Home')])])),
      layout: { after: [[el('footer', {}, [el('nav', {}, [el('a', { href: '/privacy' }, [txt('Privacy')])], { id: 'footer-nav' })])]] }
    })
    expect(issuesOf(two, 'nav-label')).toMatchObject([{ severity: 'warning', nodeId: 'footer-nav', treeId: 'after-0' }])
    expect(two.errors).toEqual([])
  })

  it('counts a nav in a component used twice, and warns about two navs with one label', () => {
    const components = { menu: { nodes: [el('nav', { 'aria-label': 'Menu' }, [el('a', { href: '/' }, [txt('Home')])], { id: 'menu-nav' })] } }
    const report = checkPage({ page: inMain(use('menu', {}, 'top'), use('menu', {}, 'bottom')), components })
    expect(issuesOf(report, 'nav-label')).toEqual([])
    expect(issuesOf(report, 'nav-label-unique')).toMatchObject([{ severity: 'warning', nodeId: 'menu-nav', instances: [{ nodeId: 'bottom' }] }])
  })

  it('doesn\'t ask for labels on navs in the two branches of one If', () => {
    const nav = (text: string) => el('nav', {}, [el('a', { href: '/' }, [txt(text)])])
    expect(issuesOf(checkPage(inMain(iff(entry('x'), [nav('A')], [nav('B')]))), 'nav-label')).toEqual([])
  })
})

describe('nesting on the rendered page', () => {
  /** A page that was valid against the components as they were when it was saved, checked with them as they are now. */
  function changedComponents(page: ReturnType<typeof inMain>, before: Record<string, TestComponent>, after: Record<string, TestComponent>) {
    const saved = validateTree(tree(...page), { kind: 'page', components: interfaces(before), expressions: () => null })
    expect(saved.ok).toBe(true)
    return checkPage({ page, components: after, unchecked: true })
  }

  it('warns about a link in a link when a component inside a link now renders one (decision 0016)', () => {
    const page = inMain(el('p', {}, [el('a', { href: '/news' }, [txt('News: '), use('teaser', {}, 'teaser-1')], { id: 'outer' })]))
    const report = changedComponents(page, { teaser: { nodes: [el('span', {}, [txt('Read')])] } }, { teaser: { nodes: [el('a', { href: '/read' }, [txt('Read')], { id: 'inner' })] } })
    expect(issuesOf(report, 'nesting')).toMatchObject([{ severity: 'warning', nodeId: 'inner', component: 'teaser', instances: [{ nodeId: 'teaser-1' }] }])
    expect(report.errors).toEqual([])
    expect(issuesOf(report, 'nesting')[0]!.message).toContain('cannot be inside another <a>')
  })

  it('refuses a link the page put in a slot of a component that is now a button', () => {
    const page = inMain(use('cta', { slots: { label: [el('a', { href: '/buy' }, [txt('Buy')], { id: 'slotted' })] } }))
    const report = changedComponents(page, { cta: { nodes: [el('div', {}, [slot('label')])] } }, { cta: { nodes: [el('button', { type: 'button' }, [slot('label')])] } })
    expect(issuesOf(report, 'nesting')).toMatchObject([{ nodeId: 'slotted', treeId: 'page-1' }])
    expect(issuesOf(report, 'nesting')[0]!.message).toContain('no interactive element inside another')
  })

  it('refuses a heading in a heading, and passes the page once the component is fixed', () => {
    const page = inMain(el('h2', {}, [txt('Plans '), use('badge', {}, 'badge-1')]))
    const report = changedComponents(page, { badge: { nodes: [el('span', {}, [txt('new')])] } }, { badge: { nodes: [el('h3', {}, [txt('new')], { id: 'badge-heading' })] } })
    expect(issuesOf(report, 'nesting')).toMatchObject([{ nodeId: 'badge-heading' }])
    expect(rulesOf(checkPage({ page, components: { badge: { nodes: [el('span', {}, [txt('new')])] } } }))).toEqual([])
  })

  it('reads every branch, and passes what the tree allows', () => {
    const page = inMain(el('p', {}, [el('a', { href: '/x' }, [iff(entry('x'), [use('teaser')], [txt('Plain')])])]))
    const report = changedComponents(page, { teaser: { nodes: [el('em', {}, [txt('Read')])] } }, { teaser: { nodes: [el('button', { type: 'button' }, [txt('Read')], { id: 'in-branch' })] } })
    expect(issuesOf(report, 'nesting')).toMatchObject([{ nodeId: 'in-branch' }])
    expect(rulesOf(checkPage(inMain(el('p', {}, [el('a', { href: '/x' }, [el('strong', {}, [txt('Bold')])])]), el('button', { type: 'button' }, [el('span', {}, [txt('Go')])]))))).toEqual([])
  })
})

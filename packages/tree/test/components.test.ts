import { describe, expect, it } from 'vitest'
import { describeComponent, type ComponentInterface, type ComponentLookup } from '../src/components.ts'
import type { TreeNode } from '../src/nodes.ts'
import { insertNode, TreeOperationError } from '../src/operations.ts'
import { bound, el, lit, pathChecker, text, tree } from './testing/helpers.ts'
import { validateTree, type IssueCode, type ValidateTreeOptions } from '../src/validate.ts'

/*
 * Components seen through, both ways: an instance counts as what its tree renders and holds, and what an instance
 * puts in a slot stands where the slot stands in the component's tree. The interfaces here are computed from the
 * components' own trees with `describeComponent`, as C5 will.
 */

const slot = (name: string): TreeNode => ({ id: `slot-${name}`, type: 'slot', name })
const island = (render: 'server' | 'client', children: TreeNode[] = [], id = `island-${render}`): TreeNode => ({ id, type: 'island', render, children })
const embed: TreeNode = { id: 'embed', type: 'embed', html: '<iframe src="https://maps.example/embed" title="Map"></iframe>' }

/** Component trees, by name, and the library of their interfaces. */
const trees: Record<string, TreeNode[]> = {
  'link': [el('a', { href: bound('props.href') }, [slot('label')])],
  'button': [el('button', { type: 'button' }, [slot('label')])],
  'card': [el('article', {}, [el('h2', {}, [slot('title')]), el('div', {}, [slot('body')]), el('a', { href: '/more' }, [text('More')])])],
  'plain-card': [el('article', {}, [slot('body')])],
  'list': [el('ul', {}, [slot('items')])],
  'item': [el('li', {}, [slot('body')])],
  'badge': [el('span', {}, [slot('text')])],
  'signup': [el('form', {}, [el('label', {}, [slot('label'), el('input', { name: 'email' })])])],
  'wrapped-link': [el('div', {}, [{ id: 'inner', type: 'component', component: 'link', slots: { label: [slot('label')] } }])],
  'with-island': [el('div', {}, [island('server', [text('Hello')])])],
  'wrapped-island': [el('section', {}, [{ id: 'inner', type: 'component', component: 'with-island', slots: {} }])],
  'islanded': [island('client', [el('div', {}, [slot('body')])])],
  'island-item': [island('client', [el('li', {}, [text('x')])])],
  'with-embed': [el('div', {}, [embed])],
  'form-box': [el('form', {}, [slot('body')])],
  'wrapped-embed': [el('section', {}, [{ id: 'inner', type: 'component', component: 'with-embed', slots: {} }])]
}

const library: Record<string, ComponentInterface> = {}
const lookup: ComponentLookup = name => Object.hasOwn(library, name) ? library[name] : undefined
// Inner components first: `wrapped-link` uses `link`.
for (const name of Object.keys(trees)) library[name] = { props: { href: { type: 'link' } }, ...describeComponent(trees[name]!, { components: lookup }) }

const instance = (component: string, slots: Record<string, TreeNode[]> = {}, id = `${component}-instance`): TreeNode => ({ id, type: 'component', component, slots })

function codes(nodes: TreeNode[], options: ValidateTreeOptions = {}): IssueCode[] {
  const result = validateTree(tree(...nodes), { components: lookup, ...options })
  return result.ok ? [] : result.issues.map(issue => issue.code)
}

describe('describeComponent', () => {
  it('finds what a component renders as and holds', () => {
    expect(library.link).toMatchObject({ root: 'a', phrasing: true, interactive: true, tags: ['a'] })
    expect(library.button).toMatchObject({ root: 'button', phrasing: true, interactive: true })
    expect(library.card).toMatchObject({ root: 'article', phrasing: false, interactive: true, tags: ['a', 'article', 'div', 'h2'] })
    expect(library['plain-card']).toMatchObject({ root: 'article', phrasing: false, interactive: false })
    expect(library.item).toMatchObject({ root: 'li' })
    expect(library.signup).toMatchObject({ root: 'form', interactive: true, tags: ['form', 'input', 'label'] })
    expect(library['wrapped-link']).toMatchObject({ root: 'div', interactive: true, tags: ['a', 'div'] })
    expect(library.link).toMatchObject({ islands: false, embeds: false })
  })

  it('finds the islands and embeds a component holds, also through the components it uses', () => {
    expect(library['with-island']).toMatchObject({ islands: true, embeds: false })
    expect(library['wrapped-island']).toMatchObject({ islands: true, embeds: false })
    expect(library['with-embed']).toMatchObject({ islands: false, embeds: true, interactive: true })
    expect(library['wrapped-embed']).toMatchObject({ islands: false, embeds: true, interactive: true })
    expect(library.islanded?.slots.body).toMatchObject({ island: 'client' })
  })

  it('finds where each slot stands', () => {
    expect(library.link?.slots.label).toEqual({ forbidden: { a: 'a' }, noInteractive: '<a>', parentTag: 'a' })
    expect(library.button?.slots.label).toEqual({ content: 'phrasing', noInteractive: '<button>', parentTag: 'button' })
    expect(library.card?.slots.title).toEqual({ content: 'phrasing', parentTag: 'h2', forbidden: { main: 'article' } })
    expect(library.card?.slots.body).toEqual({ parentTag: 'div', forbidden: { main: 'article' } })
    expect(library.list?.slots.items).toEqual({ content: { only: ['li'] }, parentTag: 'ul' })
    expect(library.signup?.slots.label).toEqual({ content: 'phrasing', parentTag: 'label', forbidden: { form: 'form', label: 'label' } })
    expect(library['wrapped-link']?.slots.label).toMatchObject({ noInteractive: '<a> in component "link"', forbidden: { a: 'a' } })
  })

  it('gives no root to a component with an island at its top: the island renders a wrapper of its own', () => {
    expect(library['island-item']).toMatchObject({ phrasing: false, islands: true })
    expect(library['island-item']?.root).toBeUndefined()
    expect(describeComponent([island('client', [el('span')])])).toMatchObject({ phrasing: true })
  })

  it('sees through If and Each at the top, and gives no root to mixed content', () => {
    const conditional = describeComponent([{ id: 'if', type: 'if', condition: lit(true), then: [el('span')], else: [el('span')] }])
    expect(conditional).toMatchObject({ root: 'span', phrasing: true, interactive: false })
    expect(describeComponent([el('span'), el('div')])).toMatchObject({ phrasing: false })
    expect(describeComponent([el('span'), el('div')]).root).toBeUndefined()
    expect(describeComponent([text('x')])).toMatchObject({ phrasing: true, interactive: false, tags: [] })
    expect(describeComponent([{ id: 'm', type: 'embed', html: '<b>x</b>' }])).toMatchObject({ phrasing: false, interactive: true })
  })
})

describe('a component\'s slot is checked where it stands', () => {
  it('refuses a link, and any interactive content, in a link component\'s slot', () => {
    expect(codes([instance('link', { label: [text('Read more')] })])).toEqual([])
    expect(codes([instance('link', { label: [el('a', { href: '/x' }, [text('x')])] })])).toEqual(['nesting'])
    expect(codes([instance('link', { label: [el('button', {}, [text('x')])] })])).toEqual(['interactive'])
    expect(codes([instance('link', { label: [instance('button', {}, 'b')] })])).toEqual(['interactive'])
    expect(codes([instance('wrapped-link', { label: [el('a', { href: '/x' })] })])).toEqual(['nesting'])
  })

  it('keeps a button\'s slot to phrasing and a list\'s slot to list items', () => {
    expect(codes([instance('button', { label: [el('div')] })])).toEqual(['nesting'])
    expect(codes([instance('list', { items: [el('li', {}, [text('x')]), instance('item', {}, 'i')] })])).toEqual([])
    expect(codes([instance('list', { items: [el('div')] })])).toEqual(['nesting'])
    expect(codes([instance('list', { items: [text('loose')] })])).toEqual(['nesting'])
    expect(codes([instance('list', { items: [{ id: 'island', type: 'island', render: 'client', children: [] }] })])).toEqual(['nesting'])
  })

  it('refuses a form in a form component\'s slot, and a label in its label', () => {
    expect(codes([instance('signup', { label: [text('Email')] })])).toEqual([])
    expect(codes([instance('signup', { label: [el('label')] })])).toEqual(['nesting'])
  })
})

describe('an instance counts as what it renders and holds', () => {
  it('refuses a button component inside a link, also when the button is in an If', () => {
    expect(codes([el('a', { href: '/x' }, [instance('button')])])).toEqual(['interactive'])
    expect(codes([el('a', { href: '/x' }, [{ id: 'if', type: 'if', condition: lit(true), then: [instance('button')] }])], { expressions: pathChecker() })).toEqual(['interactive'])
  })

  it('refuses a component that holds a link inside a link, though its root is not one', () => {
    expect(codes([el('a', { href: '/x' }, [instance('card')])])).toEqual(['nesting'])
    expect(codes([el('a', { href: '/x' }, [instance('plain-card')])])).toEqual([])
    expect(codes([el('a', { href: '/x' }, [instance('wrapped-link')])])).toEqual(['nesting'])
    expect(codes([el('button', {}, [instance('link', { label: [text('x')] })])])).toEqual(['interactive'])
  })

  it('refuses a component holding a form inside a form, and lets an inline component stand in a paragraph', () => {
    expect(codes([el('form', {}, [instance('signup')])])).toEqual(['nesting'])
    expect(codes([el('p', {}, [instance('badge', { text: [text('New')] })])])).toEqual([])
    expect(codes([el('p', {}, [instance('plain-card')])])).toEqual(['nesting'])
  })
})

describe('islands don\'t nest through components', () => {
  it('refuses a component holding an island inside an island, also through a component it uses', () => {
    expect(codes([island('client', [instance('with-island')])])).toEqual(['island'])
    expect(codes([island('server', [instance('wrapped-island')])])).toEqual(['island'])
    expect(codes([island('client', [instance('plain-card')])])).toEqual([])
    expect(codes([instance('with-island')])).toEqual([])
  })

  it('refuses a component holding an island in a slot that stands in an island', () => {
    expect(codes([instance('islanded', { body: [instance('with-island')] })])).toEqual(['island'])
    expect(codes([instance('islanded', { body: [island('server')] })])).toEqual(['island'])
    expect(codes([instance('islanded', { body: [instance('plain-card')] })])).toEqual([])
  })

  it('refuses a component with an island at its top where only some tags may stand', () => {
    expect(codes([instance('list', { items: [instance('island-item')] })])).toEqual(['nesting'])
    expect(codes([el('ul', {}, [instance('island-item')])])).toEqual(['nesting'])
  })
})

describe('a component holding an embed', () => {
  it('cannot stand in a form, also through a component it uses, or in a form component\'s slot', () => {
    expect(codes([el('form', {}, [instance('with-embed')])])).toEqual(['nesting'])
    expect(codes([el('form', {}, [el('div', {}, [instance('wrapped-embed')])])])).toEqual(['nesting'])
    expect(codes([instance('form-box', { body: [instance('with-embed')] })])).toEqual(['nesting'])
    expect(codes([instance('form-box', { body: [instance('plain-card')] })])).toEqual([])
    expect(codes([el('section', {}, [instance('with-embed')])])).toEqual([])
  })

  it('cannot stand in a link, as it may hold interactive content', () => {
    expect(codes([el('a', { href: '/x' }, [instance('with-embed')])])).toEqual(['interactive'])
  })
})

describe('the tree operations follow the same rules', () => {
  const refused = (run: () => unknown) => {
    try {
      run()
      return null
    } catch (error) {
      if (error instanceof TreeOperationError) return error.code
      throw error
    }
  }

  it('refuse a link in a link component\'s slot and a button component in a link', () => {
    const rules = { components: lookup }
    const withLink = insertNode(tree(), instance('link', {}, 'cta'), { parentId: null, index: 0 }, rules)
    expect(refused(() => insertNode(withLink, el('a', { href: '/x' }), { parentId: 'cta', list: 'slot:label', index: 0 }, rules))).toBe('nesting')
    expect(refused(() => insertNode(withLink, instance('button', {}, 'b'), { parentId: 'cta', list: 'slot:label', index: 0 }, rules))).toBe('interactive')
    expect(insertNode(withLink, text('Go', 'go'), { parentId: 'cta', list: 'slot:label', index: 0 }, rules).nodes).toHaveLength(1)
    const withAnchor = insertNode(tree(), el('a', { href: '/x' }, [], 'anchor'), { parentId: null, index: 0 }, rules)
    expect(refused(() => insertNode(withAnchor, instance('button', {}, 'b2'), { parentId: 'anchor', index: 0 }, rules))).toBe('interactive')
    expect(refused(() => insertNode(withAnchor, instance('card', {}, 'c2'), { parentId: 'anchor', index: 0 }, rules))).toBe('nesting')
  })

  it('refuse a component holding an island in an island, and one holding an embed in a form', () => {
    const rules = { components: lookup }
    const withIsland = insertNode(tree(), island('client', [], 'isle'), { parentId: null, index: 0 }, rules)
    expect(refused(() => insertNode(withIsland, instance('with-island', {}, 'w'), { parentId: 'isle', index: 0 }, rules))).toBe('island')
    const withForm = insertNode(tree(), el('form', {}, [], 'f'), { parentId: null, index: 0 }, rules)
    expect(refused(() => insertNode(withForm, instance('with-embed', {}, 'e'), { parentId: 'f', index: 0 }, rules))).toBe('nesting')
    expect(insertNode(withForm, instance('plain-card', {}, 'p'), { parentId: 'f', index: 0 }, rules).nodes).toHaveLength(1)
  })
})

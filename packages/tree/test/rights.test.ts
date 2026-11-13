import { describe, expect, it } from 'vitest'
import type { ComponentNode, NodeTree, TreeNode } from '../src/nodes.ts'
import { insertNode, moveNode, removeNode, updateNode } from '../src/operations.ts'
import { editProblems, isFieldLocked, mayAddTo, mayChangeField, mayMoveOrRemove } from '../src/rights.ts'
import { bound, el, lit, text, tree } from './testing/helpers.ts'

/*
 * What each editor role may change (editor plan C6, decision 0022): a page of two sections from the library, with a
 * heading and a link of its own; one section locked in place, the link's address locked.
 */
const instance = (id: string, extra: Partial<ComponentNode> = {}): ComponentNode =>
  ({ id, type: 'component', component: 'section', props: { title: lit({ en: 'Hello' }) }, ...extra })

const page = (): NodeTree => tree(
  el('h1', {}, [text('Welcome', 'heading-text')], 'heading'),
  el('a', { href: '/about', title: 'About us' }, [text('About', 'link-text')], 'link'),
  instance('hero', { locks: { structure: true }, slots: { content: [instance('inner')] } }),
  instance('features', { variant: 'dark' })
)
const locked = (): NodeTree => updateNode(page(), 'link', { locks: { properties: ['attributes.href'] } })

const messages = (before: NodeTree, after: NodeTree, role: 'build' | 'content') => editProblems(before, after, role).map(problem => problem.message)

describe('what each editor role may change', () => {
  it('lets a designer change anything, locks included', () => {
    const before = locked()
    const after = updateNode(removeNode(before, 'hero'), 'link', { locks: undefined, attributes: { href: lit('/x') } })
    expect(editProblems(before, after, 'design')).toEqual([])
  })

  it('lets a content editor change texts, attributes and properties as literals', () => {
    const before = page()
    let after = updateNode(before, 'heading-text', { value: lit({ en: 'Hi' }) })
    after = updateNode(after, 'link', { attributes: { href: lit('/team'), title: lit('Team') } })
    after = updateNode(after, 'features', { props: { title: lit({ en: 'Why us' }) } })
    expect(editProblems(before, after, 'content')).toEqual([])
  })

  it('keeps bindings, tags, classes, variants and structure from a content editor', () => {
    const before = page()
    expect(messages(before, updateNode(before, 'heading-text', { value: bound('entry.title') as never }), 'content')).toEqual(['Only a designer binds a value to data or changes a binding'])
    expect(messages(before, updateNode(before, 'heading', { tag: 'h2' }), 'content')).toEqual(['Only a designer changes tag'])
    expect(messages(before, updateNode(before, 'heading', { classes: ['site-big'] }), 'content')).toEqual(['Only a designer changes styles'])
    expect(messages(before, updateNode(before, 'features', { variant: 'light' }), 'content')).toEqual(['Only a designer changes variant'])
    expect(messages(before, removeNode(before, 'features'), 'content')).toEqual(['Only a builder or a designer removes parts of a page'])
    expect(messages(before, insertNode(before, instance('new'), { parentId: null, index: 4 }), 'content')).toEqual(['Only a builder or a designer adds to a page'])
    expect(messages(before, moveNode(before, 'features', { parentId: null, index: 0 }), 'content')).toContain('Only a builder or a designer moves parts of a page')
  })

  it('lets a builder place, move and remove components, fill slots and pick variants', () => {
    const before = page()
    let after = insertNode(before, instance('new'), { parentId: null, index: 4 })
    after = insertNode(after, instance('filled'), { parentId: 'features', list: 'slot:content', index: 0 })
    after = updateNode(after, 'features', { variant: 'light' })
    after = moveNode(after, 'new', { parentId: null, index: 0 })
    expect(editProblems(before, after, 'build')).toEqual([])
    expect(editProblems(before, removeNode(before, 'features'), 'build')).toEqual([])
  })

  it('keeps elements and locked parts from a builder', () => {
    const before = page()
    expect(messages(before, insertNode(before, el('p', {}, [], 'para'), { parentId: null, index: 0 }), 'build')).toEqual(['A builder adds components from the library, not elements'])
    expect(messages(before, removeNode(before, 'heading'), 'build')).toEqual(['A builder removes components, not elements'])
    expect(messages(before, removeNode(before, 'hero'), 'build')).toEqual(['This part of the page is locked: it stays where it is'])
    expect(messages(before, removeNode(before, 'inner'), 'build')).toEqual(['This part of the page is locked: it stays where it is'])
    expect(messages(before, insertNode(before, instance('new'), { parentId: 'hero', list: 'slot:content', index: 1 }), 'build')).toEqual(['This part of the page is locked: nothing can be added to it'])
    expect(messages(before, moveNode(before, 'features', { parentId: 'hero', list: 'slot:content', index: 0 }), 'build')).toHaveLength(1)
  })

  it('keeps bindings and locks from the instances a builder adds, and from what fills their slots', () => {
    const before = page()
    const boundTitle = instance('new', { props: { title: bound('entry.secret') as never } })
    expect(editProblems(before, insertNode(before, boundTitle, { parentId: null, index: 4 }), 'build')).toEqual([
      { nodeId: 'new', field: 'props.title', code: 'binding', message: 'Only a designer binds a value to data or changes a binding' }
    ])
    const withLocks = instance('new', { locks: { structure: true } })
    expect(editProblems(before, insertNode(before, withLocks, { parentId: null, index: 4 }), 'build')).toEqual([
      { nodeId: 'new', code: 'locks', message: 'Only a designer sets or lifts locks' }
    ])
    const filled = instance('new', { slots: { content: [instance('inside', { props: { title: bound('entry.secret') as never }, locks: { properties: ['props.title'] } })] } })
    expect(messages(before, insertNode(before, filled, { parentId: null, index: 4 }), 'build')).toEqual([
      'Only a designer sets or lifts locks', 'Only a designer binds a value to data or changes a binding'
    ])
    // A designer adds them as they like.
    expect(editProblems(before, insertNode(before, filled, { parentId: null, index: 4 }), 'design')).toEqual([])
  })

  it('removes a component with what fills its slots, but not past a lock inside it', () => {
    const before = tree(instance('outer', { slots: { content: [instance('inner')] } }))
    expect(editProblems(before, removeNode(before, 'outer'), 'build')).toEqual([])
    const lockedInside = updateNode(before, 'inner', { locks: { structure: true } })
    expect(messages(lockedInside, removeNode(lockedInside, 'outer'), 'build')).toEqual(['This part of the page is locked: it stays where it is'])
  })

  it('keeps locked fields and the locks themselves, even lifted in the same save', () => {
    const before = locked()
    expect(editProblems(before, updateNode(before, 'link', { attributes: { href: lit('/x'), title: lit('About us') } }), 'content')).toEqual([
      { nodeId: 'link', field: 'attributes.href', code: 'fieldLocked', message: 'attributes.href is locked' }
    ])
    expect(editProblems(before, updateNode(before, 'link', { attributes: { href: lit('/about'), title: lit('Who we are') } }), 'content')).toEqual([])
    const lifted = updateNode(before, 'link', { locks: undefined, attributes: { href: lit('/x'), title: lit('About us') } })
    expect(messages(before, lifted, 'build')).toEqual(['Only a designer sets or lifts locks', 'attributes.href is locked'])
  })

  it('answers the editor\'s questions per node and field', () => {
    const link = locked().nodes[1]!
    const hero = page().nodes[2] as TreeNode
    expect(isFieldLocked(link, 'attributes.href')).toBe(true)
    expect(isFieldLocked(link, 'attributes.title')).toBe(false)
    expect(mayChangeField(link, 'attributes.title', 'content')).toBe(true)
    expect(mayChangeField(link, 'attributes.href', 'build')).toBe(false)
    expect(mayChangeField(link, 'attributes.href', 'design')).toBe(true)
    expect(mayChangeField(hero, 'variant', 'content')).toBe(false)
    expect(mayChangeField(hero, 'variant', 'build')).toBe(true)
    expect(mayAddTo(null, 'content')).toBe(false)
    expect(mayAddTo(hero, 'build')).toBe(false)
    expect(mayMoveOrRemove(hero, null, 'build')).toBe(false)
    expect(mayMoveOrRemove(page().nodes[3]!, null, 'build')).toBe(true)
  })
})

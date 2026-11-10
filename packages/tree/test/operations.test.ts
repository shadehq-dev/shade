import { describe, expect, it } from 'vitest'
import type { ComponentInterface, ComponentLookup } from '../src/components.ts'
import { SCHEMA_VERSION, type ElementNode, type NodeTree, type TreeNode } from '../src/nodes.ts'
import { diffTrees } from '../src/diff.ts'
import { duplicateNode, insertNode, moveNode, removeNode, TreeOperationError, updateNode } from '../src/operations.ts'
import { el, lit, text, tree } from './testing/helpers.ts'
import { validateTree } from '../src/validate.ts'
import { findNode, idsIn } from '../src/walk.ts'

/** The thrown TreeOperationError's code, or null when `run` doesn't throw. */
function refused(run: () => unknown): string | null {
  try {
    run()
    return null
  } catch (error) {
    if (error instanceof TreeOperationError) return error.code
    throw error
  }
}

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze)
    Object.freeze(value)
  }
  return value
}

function sample(): NodeTree {
  return deepFreeze(tree(
    el('section', {}, [
      el('h2', {}, [text('Title', 'title-text')], 'title'),
      el('p', {}, [text('Body', 'body-text')], 'body')
    ], 'section'),
    el('ul', {}, [el('li', {}, [text('One', 'one-text')], 'one'), el('li', {}, [text('Two', 'two-text')], 'two')], 'list'),
    { id: 'cond', type: 'if', condition: lit(true), then: [el('div', {}, [], 'then-div')] }
  ))
}

describe('insertNode', () => {
  it('inserts at a position without changing the input, sharing untouched subtrees', () => {
    const before = sample()
    const after = insertNode(before, el('p', {}, [text('New', 'new-text')], 'new'), { parentId: 'section', index: 1 })
    expect(findNode(after, 'new')).toMatchObject({ parentId: 'section', list: 'children', index: 1 })
    expect(findNode(before, 'new')).toBeNull()
    expect(after.nodes[1]).toBe(before.nodes[1])
    expect(validateTree(after).ok).toBe(true)
  })

  it('inserts into an If\'s else branch and at the top, clamping the index', () => {
    const before = sample()
    const inElse = insertNode(before, el('div', {}, [], 'else-div'), { parentId: 'cond', list: 'else', index: 5 })
    expect(findNode(inElse, 'else-div')).toMatchObject({ parentId: 'cond', list: 'else', index: 0 })
    const atTop = insertNode(before, el('footer', {}, [], 'foot'), { parentId: null, index: 99 })
    expect(atTop.nodes.at(-1)?.id).toBe('foot')
  })

  it('refuses ids already in the tree or used twice in the node', () => {
    expect(refused(() => insertNode(sample(), el('div', {}, [], 'title'), { parentId: null, index: 0 }))).toBe('duplicate-id')
    expect(refused(() => insertNode(sample(), el('div', {}, [el('span', {}, [], 'x')], 'x'), { parentId: null, index: 0 }))).toBe('duplicate-id')
  })

  it('refuses an unknown parent, a list the parent does not have, and a malformed node', () => {
    expect(refused(() => insertNode(sample(), el('div'), { parentId: 'nope', index: 0 }))).toBe('not-found')
    expect(refused(() => insertNode(sample(), el('div'), { parentId: 'section', list: 'then', index: 0 }))).toBe('list')
    expect(refused(() => insertNode(sample(), el('div'), { parentId: null, list: 'else', index: 0 }))).toBe('list')
    expect(refused(() => insertNode(sample(), el('div'), { parentId: 'title-text', index: 0 }))).toBe('list')
    expect(refused(() => insertNode(sample(), { ...el('div'), onclick: 'x' } as TreeNode, { parentId: null, index: 0 }))).toBe('structure')
  })

  it('refuses what the nesting rules refuse there, as validateTree would', () => {
    expect(refused(() => insertNode(sample(), el('script'), { parentId: null, index: 0 }))).toBe('tag')
    expect(refused(() => insertNode(sample(), el('div'), { parentId: 'body', index: 0 }))).toBe('nesting')
    expect(refused(() => insertNode(sample(), el('div'), { parentId: 'list', index: 0 }))).toBe('nesting')
    const link = insertNode(sample(), el('a', { href: '/x' }, [], 'link'), { parentId: 'body', index: 0 })
    expect(refused(() => insertNode(link, el('a', { href: '/y' }), { parentId: 'link', index: 0 }))).toBe('nesting')
    expect(refused(() => insertNode(link, el('button'), { parentId: 'link', index: 0 }))).toBe('interactive')
    expect(refused(() => insertNode(sample(), { id: 's', type: 'slot', name: 'body' }, { parentId: null, index: 0 }))).toBe('slot')
    expect(insertNode(sample(), { id: 's', type: 'slot', name: 'body' }, { parentId: null, index: 0 }, { kind: 'component' }).nodes[0]?.id).toBe('s')
  })

  it('checks component slots against the component', () => {
    const library: Record<string, ComponentInterface> = { card: { props: {}, slots: { body: { allow: ['button'] } } }, button: { props: {}, slots: {}, root: 'button' } }
    const components: ComponentLookup = name => library[name]
    const withCard = insertNode(sample(), { id: 'card', type: 'component', component: 'card' }, { parentId: null, index: 0 }, { components })
    expect(refused(() => insertNode(withCard, el('div'), { parentId: 'card', list: 'slot:footer', index: 0 }, { components }))).toBe('list')
    expect(refused(() => insertNode(withCard, el('div'), { parentId: 'card', list: 'slot:body', index: 0 }, { components }))).toBe('component')
    const filled = insertNode(withCard, { id: 'b', type: 'component', component: 'button' }, { parentId: 'card', list: 'slot:body', index: 0 }, { components })
    expect(findNode(filled, 'b')).toMatchObject({ parentId: 'card', list: 'slot:body' })
    expect(refused(() => insertNode(sample(), { id: 'x', type: 'component', component: 'nope' }, { parentId: null, index: 0 }, { components }))).toBe('component')
  })
})

describe('moveNode', () => {
  it('moves a subtree, counting the index after it left its place', () => {
    const before = sample()
    const after = moveNode(before, 'one', { parentId: 'list', index: 1 })
    expect((after.nodes[1] as ElementNode).children?.map(node => node.id)).toEqual(['two', 'one'])
    expect((before.nodes[1] as ElementNode).children?.map(node => node.id)).toEqual(['one', 'two'])
  })

  it('returns the same tree for a move to where it is', () => {
    const before = sample()
    expect(moveNode(before, 'one', { parentId: 'list', index: 0 })).toBe(before)
  })

  it('moves between lists of different parents', () => {
    const after = moveNode(sample(), 'then-div', { parentId: 'section', index: 0 })
    expect(findNode(after, 'then-div')).toMatchObject({ parentId: 'section', index: 0 })
    expect((after.nodes[2] as TreeNode & { type: 'if' }).then).toEqual([])
  })

  it('refuses moving a node into itself or its subtree, and to a place the rules refuse', () => {
    expect(refused(() => moveNode(sample(), 'section', { parentId: 'title', index: 0 }))).toBe('cycle')
    expect(refused(() => moveNode(sample(), 'section', { parentId: 'section', index: 0 }))).toBe('cycle')
    expect(refused(() => moveNode(sample(), 'one', { parentId: 'section', index: 0 }))).toBe('nesting')
    expect(refused(() => moveNode(sample(), 'then-div', { parentId: 'body', index: 0 }))).toBe('nesting')
    expect(refused(() => moveNode(sample(), 'nope', { parentId: null, index: 0 }))).toBe('not-found')
  })
})

describe('removeNode', () => {
  it('removes a node with its subtree', () => {
    const after = removeNode(sample(), 'section')
    expect(idsIn(after.nodes).has('title-text')).toBe(false)
    expect(after.nodes).toHaveLength(2)
    expect(refused(() => removeNode(sample(), 'nope'))).toBe('not-found')
  })
})

describe('duplicateNode', () => {
  it('copies a subtree right after the original with new ids everywhere', () => {
    const before = sample()
    const { tree: after, id } = duplicateNode(before, 'section')
    expect(after.nodes[1]?.id).toBe(id)
    const original = idsIn([before.nodes[0]!])
    const copy = idsIn([after.nodes[1]!])
    expect(copy.size).toBe(original.size)
    for (const copied of copy) expect(original.has(copied)).toBe(false)
    expect(validateTree(after).ok).toBe(true)
  })

  it('copies values instead of sharing them', () => {
    const { tree: after, id } = duplicateNode(sample(), 'title-text')
    const copy = findNode(after, id)!.node as TreeNode & { type: 'text' }
    const original = findNode(after, 'title-text')!.node as TreeNode & { type: 'text' }
    expect(copy.value).toEqual(original.value)
    expect(copy.value).not.toBe(original.value)
  })
})

describe('updateNode', () => {
  it('replaces the fields it names and removes those set to undefined', () => {
    const withLink = insertNode(sample(), el('a', { href: '/x' }, [], 'link'), { parentId: 'body', index: 0 })
    const after = updateNode(withLink, 'link', { attributes: { href: lit('/y'), title: lit({ en: 'Y' }) } })
    expect(findNode(after, 'link')!.node).toMatchObject({ attributes: { href: lit('/y'), title: lit({ en: 'Y' }) } })
    const cleared = updateNode(after, 'link', { attributes: undefined })
    expect(findNode(cleared, 'link')!.node).not.toHaveProperty('attributes')
  })

  it('changes a tag only where the new tag may stand and can hold the children', () => {
    expect(findNode(updateNode(sample(), 'title', { tag: 'h3' }), 'title')!.node).toMatchObject({ tag: 'h3' })
    expect(refused(() => updateNode(sample(), 'body', { tag: 'li' }))).toBe('nesting')
    expect(refused(() => updateNode(sample(), 'section', { tag: 'p' }))).toBe('nesting')
    expect(refused(() => updateNode(sample(), 'section', { tag: 'script' }))).toBe('tag')
  })

  it('refuses a change that makes a link inside a link', () => {
    const nested = insertNode(sample(), el('span', {}, [], 'inner'), { parentId: 'body', index: 0 })
    const outer = updateNode(nested, 'body', { tag: 'p' })
    const asLink = insertNode(outer, el('a', { href: '/x' }, [el('span', {}, [], 'span-in-link')], 'outer-link'), { parentId: 'body', index: 0 })
    expect(refused(() => updateNode(asLink, 'span-in-link', { tag: 'a', attributes: { href: lit('/y') } }))).toBe('nesting')
  })

  it('refuses changing the id, type or children, and fields of the wrong shape', () => {
    expect(refused(() => updateNode(sample(), 'title', { id: 'other' } as never))).toBe('field')
    expect(refused(() => updateNode(sample(), 'title', { children: [] } as never))).toBe('field')
    expect(refused(() => updateNode(sample(), 'cond', { then: [] } as never))).toBe('field')
    expect(refused(() => updateNode(sample(), 'title', { tag: 42 } as never))).toBe('structure')
    expect(refused(() => updateNode(sample(), 'title', { onclick: 'x' } as never))).toBe('structure')
    expect(refused(() => updateNode(sample(), 'nope', {}))).toBe('not-found')
  })
})

describe('the operations and validateTree agree', () => {
  it('accept and refuse the same placements, over many random insertions', () => {
    // A small seeded generator, so a failure can be replayed.
    let seed = 20261018
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31
      return seed % n
    }
    const tags = ['div', 'p', 'span', 'a', 'button', 'ul', 'li', 'h2', 'strong', 'section', 'label', 'input', 'table', 'tr', 'td', 'form', 'img', 'details', 'summary']
    const make = (id: string): TreeNode => {
      const tag = tags[random(tags.length)]!
      if (random(5) === 0) return text('x', id)
      if (random(8) === 0) return { id, type: 'if', condition: lit(true), then: [] }
      return el(tag, tag === 'a' ? { href: '/' } : {}, ['img', 'input'].includes(tag) ? undefined : [], id)
    }
    let current = tree()
    let accepted = 0
    for (let step = 0; step < 600; step++) {
      const ids = [...idsIn(current.nodes)]
      const parent = ids.length && random(4) ? ids[random(ids.length)]! : null
      const found = parent ? findNode(current, parent)!.node : null
      const list = found?.type === 'if' ? (random(2) ? 'then' : 'else') : 'children'
      const node = make(`r${step}`)
      const position = { parentId: parent, list: list as 'children', index: random(3) }
      let next: NodeTree
      try {
        next = insertNode(current, node, position)
      } catch (error) {
        if (!(error instanceof TreeOperationError)) throw error
        if (['not-found', 'list'].includes(error.code)) continue
        // Refused by the operation: placing it by hand must fail validation too.
        const forced = structuredClone(current) as NodeTree
        if (parent === null) {
          forced.nodes.unshift(node)
        } else {
          const host = findNode(forced, parent)!.node as TreeNode & Record<string, TreeNode[] | undefined>
          host[list] = [node, ...host[list] ?? []]
        }
        expect(validateTree(forced).ok, `step ${step}: ${error.message}`).toBe(false)
        continue
      }
      const checked = validateTree(next)
      expect(checked.ok, `step ${step}: ${JSON.stringify(checked.ok ? '' : checked.issues)}`).toBe(true)
      current = next
      accepted++
    }
    expect(accepted).toBeGreaterThan(50)
  })
})

/** A chain of `levels` divs as plain JSON, built without recursion. */
function chain(levels: number, prefix = 'd'): TreeNode {
  let node: TreeNode = el('div', {}, [], `${prefix}0`)
  for (let level = 1; level < levels; level++) node = el('div', {}, [node], `${prefix}${level}`)
  return node
}

describe('untrusted nodes and the size limits', () => {
  it('refuses a node nested 20,000 levels deep without overflowing the stack', () => {
    const deep = chain(20_000)
    expect(refused(() => insertNode(sample(), deep, { parentId: null, index: 0 }))).toBe('too-large')
    expect(refused(() => updateNode(sample(), 'section', { attributes: { title: lit(deep as never) } }))).toBe('too-large')
  })

  it('refuses a node with a __proto__ key before its schema reads it', () => {
    const node = JSON.parse('{"id":"p","type":"element","tag":"div","attributes":{"__proto__":{"kind":"literal","value":"x"}}}')
    expect(refused(() => insertNode(sample(), node, { parentId: null, index: 0 }))).toBe('structure')
  })

  it('refuses an insert, a move or a duplicate past maxNodes or maxDepth', () => {
    // The sample has 12 nodes, 3 levels deep at most (section > h2 > text).
    expect(refused(() => insertNode(sample(), el('div'), { parentId: null, index: 0 }, { maxNodes: 12 }))).toBe('too-large')
    expect(insertNode(sample(), el('div'), { parentId: null, index: 0 }, { maxNodes: 13 }).nodes).toHaveLength(4)
    expect(refused(() => insertNode(sample(), chain(3, 'c'), { parentId: 'body', index: 0 }, { maxDepth: 3 }))).toBe('too-large')
    expect(refused(() => insertNode(sample(), el('span'), { parentId: 'body-text', index: 0 }, { maxDepth: 1 }))).toBe('list')
    expect(refused(() => moveNode(sample(), 'section', { parentId: 'then-div', index: 0 }, { maxDepth: 3 }))).toBe('too-large')
    expect(findNode(moveNode(sample(), 'section', { parentId: 'then-div', index: 0 }, { maxDepth: 4 }), 'title-text')?.ancestors).toHaveLength(4)
    expect(refused(() => duplicateNode(sample(), 'section', { maxNodes: 16 }))).toBe('too-large')
    expect(duplicateNode(sample(), 'section', { maxNodes: 17 }).tree.nodes).toHaveLength(4)
  })

  it('walks, finds, changes and compares a tree deeper than the call stack', () => {
    const deep: NodeTree = { version: SCHEMA_VERSION, nodes: [chain(50_000)] }
    expect(findNode(deep, 'd0')?.ancestors).toHaveLength(49_999)
    expect(idsIn(deep.nodes).size).toBe(50_000)
    const removed = removeNode(deep, 'd0')
    expect(findNode(removed, 'd0')).toBeNull()
    expect(findNode(removed, 'd1')?.node).toMatchObject({ children: [] })
    expect(diffTrees(deep, removed)).toEqual([{ kind: 'removed', node: expect.objectContaining({ id: 'd0' }), from: { parentId: 'd1', list: 'children' } }])
    expect(validateTree(deep)).toMatchObject({ ok: false, issues: [{ code: 'too-large' }] })
  })
})

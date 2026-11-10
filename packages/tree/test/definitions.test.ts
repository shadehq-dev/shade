import { describe, expect, it } from 'vitest'
import { instancesIn, placedSlots, validateComponent, type ComponentDefinition } from '../src/definitions.ts'
import type { TreeNode } from '../src/nodes.ts'

const text = (id: string, words: string): TreeNode => ({ id, type: 'text', value: { kind: 'literal', value: { en: words } } }) as TreeNode

const card: ComponentDefinition = {
  tree: { version: 2, nodes: [{ id: 'root', type: 'element', tag: 'article', children: [
    { id: 'title', type: 'element', tag: 'h3', children: [text('t', 'Card')] },
    { id: 'body', type: 'slot', name: 'body', fallback: [text('f', 'Nothing here')] }
  ] }] },
  props: { tone: { type: 'choice', choices: ['calm', 'loud'] } },
  slots: { body: {} },
  variants: { raised: { classes: ['card--raised'] } },
  defaultVariant: 'raised',
  defaults: { tone: 'calm' }
}

describe('validateComponent (review rendering 2)', () => {
  it('accepts a component that holds together, and gives its tree as checked', () => {
    const result = validateComponent(card, { name: 'card', languages: { default: 'en' } })
    expect(result.ok).toBe(true)
    if (result.ok) expect(placedSlots(result.tree.nodes)).toEqual(new Set(['body']))
  })

  it('refuses what doesn\'t: its properties, defaults, variants and slots', () => {
    const result = validateComponent({
      ...card,
      props: { tone: { type: 'choice' }, list: { type: 'text', source: 'collection:posts' } },
      slots: { body: {}, footer: {} },
      variants: { raised: { classes: ['not a class'] } },
      defaultVariant: 'flat',
      defaults: { tone: 'calm', size: 3 }
    }, { name: 'card', languages: { default: 'en' } })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.issues.map(issue => issue.path).sort()).toEqual([
        'defaultVariant', 'defaults.size', 'defaults.tone', 'props.list.source', 'props.tone.choices', 'slots.footer', 'variants.raised.classes.0'
      ])
    }
  })

  it('refuses an instance of itself and a tree that isn\'t one', () => {
    const self = validateComponent({ ...card, tree: { version: 2, nodes: [{ id: 'me', type: 'component', component: 'card' }] }, slots: {} }, { name: 'card', components: () => ({ props: {}, slots: {} }) })
    expect(self.ok).toBe(false)
    expect(validateComponent({ ...card, tree: 'nope' }, { name: 'card' }).ok).toBe(false)
  })

  it('finds the instances and slots a tree holds, however deep', () => {
    const nodes = [{ id: 'a', type: 'element', tag: 'div', children: [{ id: 'b', type: 'component', component: 'pair' }, { id: 's', type: 'slot', name: 'aside' }] }] as TreeNode[]
    expect(instancesIn(nodes)).toEqual(new Set(['pair']))
    expect(placedSlots(nodes)).toEqual(new Set(['aside']))
  })
})

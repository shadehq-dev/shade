import { el, show, slot, tree, use, v, words } from '../../build'
import { describe, expect, it } from 'vitest'
import { checkComponent } from '../../tools/components'

const card = { name: 'card', component: { tree: tree(el('root', 'article', [slot('body', 'body', [words('empty', { en: 'Nothing', nl: 'Niets' })])])), props: {}, slots: { body: {} } } }

describe('checkComponent (review rendering 3)', () => {
  it('takes a component that holds together, with the components it uses', () => {
    const page = { name: 'page-card', component: { tree: tree(use('c', 'card', {}, { body: [words('hi', { en: 'Hi', nl: 'Hoi' })] })), props: {} } }
    expect(checkComponent(card)).toEqual([])
    expect(checkComponent(page, { uses: [card] })).toEqual([])
  })

  it('says what the editor would refuse: its tree, its slots, its styles', () => {
    const broken = {
      name: 'broken',
      component: { tree: tree(el('root', 'div', [show('t', 'props.missing')])), props: {}, slots: { aside: {} } },
      local: { root: { rules: [{ declarations: { color: v('no-such-colour') } }] } }
    }
    const problems = checkComponent(broken)
    expect(problems.some(problem => problem.startsWith('tree.'))).toBe(true)
    expect(problems.some(problem => problem.startsWith('local.'))).toBe(true)
    // Slots are checked in a tree that reads well.
    expect(checkComponent({ ...card, component: { ...card.component, slots: { body: {}, aside: {} } } })).toEqual(['slots.aside: The slot aside is not placed in the component'])
  })
})

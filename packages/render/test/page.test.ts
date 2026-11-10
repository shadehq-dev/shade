import { describe, expect, it } from 'vitest'
import { hasMainHeading } from '../src/page.ts'

describe('hasMainHeading', () => {
  const h1 = { id: 'h', type: 'element', tag: 'h1', children: [] }
  const tree = (...nodes: unknown[]) => ({ nodes })

  it('finds an h1 wherever the page can show one, not only among children', () => {
    expect(hasMainHeading(tree({ id: 'e', type: 'element', tag: 'main', children: [h1] }))).toBe(true)
    expect(hasMainHeading(tree({ id: 'i', type: 'if', condition: true, then: [], else: [h1] }))).toBe(true)
    expect(hasMainHeading(tree({ id: 'l', type: 'each', children: [], empty: [h1] }))).toBe(true)
    expect(hasMainHeading(tree({ id: 's', type: 'slot', name: 'default', fallback: [h1] }))).toBe(true)
    expect(hasMainHeading(tree({ id: 'c', type: 'component', component: 'hero', slots: { title: [h1] } }))).toBe(true)
  })

  it('answers no for a page without one, or without a tree', () => {
    expect(hasMainHeading(tree({ id: 'e', type: 'element', tag: 'h2', children: [] }))).toBe(false)
    expect(hasMainHeading(null)).toBe(false)
  })
})

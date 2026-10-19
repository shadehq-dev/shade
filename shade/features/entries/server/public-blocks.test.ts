import { afterEach, describe, expect, it } from 'vitest'
import { toNodeTree, type BlockNode } from '../../../blocks'
import type { FieldDescriptor } from '../../../fields'
import { setPluginSwitch } from '../../../platform/plugins/switch'
import { publicBlockViews } from './public-blocks'

/*
 * The public entries API gives every blocks field as its block view (decision 0058, point 9), wherever the field is:
 * a plugin's collection may put one in a group or a repeater (the save gate checks them there too), and they are
 * stored as node trees like a top-level one.
 */

const hero: BlockNode = { id: 'h1', type: 'hero', props: { headline: 'Hi' } }
const offBlock: BlockNode = { id: 'p1', type: 'shop.offer', props: {} }
const section: BlockNode = { id: 's1', type: 'section', props: {}, children: [hero, offBlock] }

const fields = [
  { name: 'title', kind: 'text' },
  { name: 'content', kind: 'blocks' },
  { name: 'hidden', kind: 'blocks' },
  { name: 'empty', kind: 'blocks' },
  { name: 'aside', kind: 'group', fields: [{ name: 'body', kind: 'blocks' }] },
  { name: 'steps', kind: 'repeater', fields: [{ name: 'label', kind: 'text' }, { name: 'body', kind: 'blocks' }] }
] as unknown as FieldDescriptor[]

describe('publicBlockViews', () => {
  afterEach(() => setPluginSwitch([], []))

  it('gives blocks fields in groups and repeater items their block view, not the stored node tree', () => {
    const data = {
      title: 'Ovens',
      content: toNodeTree([hero]),
      empty: null,
      aside: { body: toNodeTree([section]) },
      steps: [{ id: 'r1', label: 'One', body: toNodeTree([hero]) }, { id: 'r2', label: 'Two', body: toNodeTree([]) }]
    }
    expect(publicBlockViews(fields, data)).toEqual({
      title: 'Ovens',
      content: [hero],
      empty: null,
      aside: { body: [section] },
      steps: [{ id: 'r1', label: 'One', body: [hero] }, { id: 'r2', label: 'Two', body: [] }]
    })
  })

  it('adds no field the data does not hold (one publicApi.fields leaves out), and keeps a null one null', () => {
    const out = publicBlockViews(fields, { title: 'Ovens', empty: null, aside: {}, steps: [{ id: 'r1', label: 'One' }] })
    expect(out).toEqual({ title: 'Ovens', empty: null, aside: {}, steps: [{ id: 'r1', label: 'One' }] })
    expect(Object.hasOwn(out, 'hidden')).toBe(false)
    expect(Object.hasOwn(out, 'content')).toBe(false)
  })

  it('leaves out the blocks of plugins that are off, in nested fields too (decision 0011)', () => {
    setPluginSwitch(['shop'], [])
    const out = publicBlockViews(fields, { content: [offBlock, hero], aside: { body: toNodeTree([section]) }, steps: [{ id: 'r1', body: toNodeTree([offBlock]) }] })
    expect(out).toEqual({ content: [hero], aside: { body: [{ ...section, children: [hero] }] }, steps: [{ id: 'r1', body: [] }] })
  })
})

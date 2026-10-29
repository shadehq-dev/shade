import { describe, expect, it } from 'vitest'
import type { BlockNode } from '../../../blocks/types'
import { diffEntryData } from './diff'
import type { FieldDescriptor } from '../../../fields'

const fields: FieldDescriptor[] = [
  { kind: 'text', name: 'title', label: 'Title' },
  { kind: 'group', name: 'seo', label: 'SEO', fields: [{ kind: 'text', name: 'title', label: 'SEO title' }, { kind: 'toggle', name: 'noindex', label: 'Hide' }] },
  { kind: 'repeater', name: 'faq', label: 'Questions', fields: [{ kind: 'text', name: 'question', label: 'Question' }] },
  { kind: 'blocks', name: 'content', label: 'Content' }
]

const hero = (id: string, headline: string): BlockNode => ({ id, type: 'hero', variant: 'centered', props: { headline } })

describe('diffEntryData', () => {
  it('lists changed fields in field order, inside groups, with their labels', () => {
    const before = { title: 'Over ons', seo: { title: 'Over', noindex: false }, faq: [{ id: 'q', question: 'Wie?' }], content: [hero('a', 'Hoi')] }
    const after = { title: 'Over ons', seo: { noindex: false, title: 'Over SHADE' }, faq: [{ id: 'q', question: 'Wat?' }], content: [hero('a', 'Hallo'), hero('b', 'Nieuw')] }
    expect(diffEntryData(fields, before, after)).toEqual([
      { kind: 'field', path: ['seo', 'title'], labels: ['SEO', 'SEO title'] },
      { kind: 'field', path: ['faq'], labels: ['Questions'] },
      {
        kind: 'blocks',
        path: ['content'],
        labels: ['Content'],
        changes: [
          { kind: 'changed', block: hero('a', 'Hallo'), props: ['headline'], variant: false },
          { kind: 'added', block: hero('b', 'Nieuw') }
        ]
      }
    ])
  })

  it('treats missing values as null, ignores key order and keys that are not fields', () => {
    const before = { title: 'Home', seo: { title: null, noindex: false }, faq: [], content: [] }
    const after = { content: [], faq: [], seo: { noindex: false }, title: 'Home', updatedAt: '2026-10-11' }
    expect(diffEntryData(fields, before, after)).toEqual([])
    const link: FieldDescriptor[] = [{ kind: 'link', name: 'link', label: 'Link' }]
    expect(diffEntryData(link, { link: { url: '/a', kind: 'url' } }, { link: { kind: 'url', url: '/a' } })).toEqual([])
    expect(diffEntryData(link, { link: { kind: 'url', url: '/a' } }, { link: { kind: 'url', url: '/b' } })).toHaveLength(1)
  })
})

describe('diffEntryData on a tree field (editor plan C8)', () => {
  it('lists its changes node by node, with words in the language asked for', () => {
    const tree: FieldDescriptor[] = [{ kind: 'tree', name: 'content', label: 'Content' }]
    const heading = (words: Record<string, string>) => ({ id: 'h', type: 'element', tag: 'h1', children: [{ id: 't', type: 'text', value: { kind: 'literal', value: words } }] })
    const before = { content: { version: 2, nodes: [heading({ nl: 'Welkom', en: 'Welcome' })] } }
    const after = { content: { version: 2, nodes: [heading({ nl: 'Hallo', en: 'Welcome' })] } }
    expect(diffEntryData(tree, before, after, 'en')).toEqual([{
      kind: 'tree',
      path: ['content'],
      labels: ['Content'],
      changes: [{ kind: 'changed', node: { id: 't', type: 'text', text: 'Welcome' }, fields: ['value.nl'] }],
      more: 0
    }])
    // A page with no tree yet is an empty one.
    expect(diffEntryData(tree, {}, after)[0]).toMatchObject({ kind: 'tree', changes: [{ kind: 'added', node: { id: 'h', tag: 'h1', text: 'Hallo' } }] })
    expect(diffEntryData(tree, after, after)).toEqual([])
  })
})

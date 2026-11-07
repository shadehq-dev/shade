import { describe, expect, it } from 'vitest'
import { diffEntryData } from '../../../../features/entries/shared/diff'
import type { FieldDescriptor } from '../../../../fields'

const fields: FieldDescriptor[] = [
  { kind: 'text', name: 'title', label: 'Title' },
  { kind: 'group', name: 'seo', label: 'SEO', fields: [{ kind: 'text', name: 'title', label: 'SEO title' }, { kind: 'toggle', name: 'noindex', label: 'Hide' }] },
  { kind: 'repeater', name: 'faq', label: 'Questions', fields: [{ kind: 'text', name: 'question', label: 'Question' }] }
]

describe('diffEntryData', () => {
  it('lists changed fields in field order, inside groups, with their labels', () => {
    const before = { title: 'Over ons', seo: { title: 'Over', noindex: false }, faq: [{ id: 'q', question: 'Wie?' }] }
    const after = { title: 'Over ons', seo: { noindex: false, title: 'Over SHADE' }, faq: [{ id: 'q', question: 'Wat?' }] }
    expect(diffEntryData(fields, before, after)).toEqual([
      { kind: 'field', path: ['seo', 'title'], labels: ['SEO', 'SEO title'] },
      { kind: 'field', path: ['faq'], labels: ['Questions'] }
    ])
  })

  it('treats missing values as null, ignores key order and keys that are not fields', () => {
    const before = { title: 'Home', seo: { title: null, noindex: false }, faq: [] }
    const after = { faq: [], seo: { noindex: false }, title: 'Home', updatedAt: '2026-10-11' }
    expect(diffEntryData(fields, before, after)).toEqual([])
    const link: FieldDescriptor[] = [{ kind: 'link', name: 'link', label: 'Link' }]
    expect(diffEntryData(link, { link: { url: '/a', kind: 'url' } }, { link: { kind: 'url', url: '/a' } })).toEqual([])
    expect(diffEntryData(link, { link: { kind: 'url', url: '/a' } }, { link: { kind: 'url', url: '/b' } })).toHaveLength(1)
  })
})

describe('diffEntryData on a json field holding a node tree (editor plan C8)', () => {
  it('lists its changes node by node, with words in the language asked for', () => {
    const tree: FieldDescriptor[] = [{ kind: 'json', name: 'content', label: 'Content', check: 'website:tree' }]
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
    // Any other json value changes as a whole.
    expect(diffEntryData(tree, { content: { label: 'a' } }, { content: { label: 'b' } })).toEqual([{ kind: 'field', path: ['content'], labels: ['Content'] }])
  })
})

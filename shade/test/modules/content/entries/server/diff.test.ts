import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import { diffEntryData } from '../../../../../modules/content/entries/server/diff.ts'
import { registerFieldCheck, unregisterFieldChecks } from '../../../../../modules/content/entries/server/field-checks.ts'
import type { FieldDescriptor } from '../../../../../modules/content/fields/index.ts'
import { cardCheck } from '../../../../testing/fixtures/modules/entry-probe/server/cards.ts'
import { contentCheck } from '../../../../testing/fixtures/modules/entry-probe/server/content.ts'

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

// A json field's changes are its check's module's to describe (decision 0008): core never reads the value's shape.
describe('diffEntryData on a json field', () => {
  const card: FieldDescriptor[] = [{ kind: 'json', name: 'card', label: 'Card', check: 'probe:card' }]
  const content: FieldDescriptor[] = [{ kind: 'json', name: 'content', label: 'Content', check: 'probe:content' }]

  beforeEach(() => {
    registerFieldCheck('probe', 'card', cardCheck)
    registerFieldCheck('probe', 'content', contentCheck)
    setInstalledModuleSwitch(['probe'], ['probe'])
  })
  afterEach(() => {
    unregisterFieldChecks(['probe:card', 'probe:content', 'probe:broken'])
    setInstalledModuleSwitch([], [])
  })

  it('lists the changes its check describes, with the words in the language asked for', () => {
    expect(diffEntryData(card, { card: { label: 'Oud', size: 1 } }, { card: { label: 'Nieuw', size: 2 } }, 'en')).toEqual([{
      kind: 'value',
      path: ['card'],
      labels: ['Card'],
      changes: [{ kind: 'changed', label: { message: 'Card' }, excerpt: 'Nieuw', details: [{ message: 'label' }, { message: 'size' }] }],
      more: 0,
      note: { message: 'In en' }
    }])
    // A missing value is the check's empty one, so a card from nothing is compared with an empty card.
    expect(diffEntryData(card, {}, { card: { label: 'Nieuw', size: 1 } })[0]).toMatchObject({ kind: 'value', changes: [{ excerpt: 'Nieuw', details: [{ message: 'label' }] }] })
    expect(diffEntryData(card, { card: { label: 'Zelfde', size: 1 } }, { card: { size: 1, label: 'Zelfde' } })).toEqual([])
    // A difference its check doesn't count (none listed) is no change.
    expect(diffEntryData(card, { card: { label: 'Zelfde', size: 1, extra: true } }, { card: { label: 'Zelfde', size: 1 } })).toEqual([])
  })

  it('compares the value as a whole when nobody describes it: no changes, an unknown check or a plugin switched off', () => {
    const whole = (descriptor: FieldDescriptor[], name: string) => [{ kind: 'field', path: [name], labels: [descriptor[0]!.label] }]
    expect(diffEntryData(content, { content: { label: 'a' } }, { content: { label: 'b' } })).toEqual(whole(content, 'content'))
    const missing: FieldDescriptor[] = [{ kind: 'json', name: 'card', label: 'Card', check: 'gone:card' }]
    expect(diffEntryData(missing, { card: { label: 'a' } }, { card: { label: 'b' } })).toEqual(whole(missing, 'card'))
    setInstalledModuleSwitch(['probe'], [])
    expect(diffEntryData(card, { card: { label: 'a' } }, { card: { label: 'b' } })).toEqual(whole(card, 'card'))
  })

  it('fails loudly when a plugin describes its changes in another shape', () => {
    registerFieldCheck('probe', 'broken', { ...cardCheck, changes: () => JSON.parse('{ "changes": [{ "kind": "renamed" }], "more": 0 }') })
    const broken: FieldDescriptor[] = [{ kind: 'json', name: 'card', label: 'Card', check: 'probe:broken' }]
    expect(() => diffEntryData(broken, { card: { label: 'a' } }, { card: { label: 'b' } })).toThrow('The probe plugin\'s field check probe:broken described its changes in a shape that isn\'t { changes, more, note? }')
  })
})

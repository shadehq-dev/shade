import { describe, expect, it } from 'vitest'
import type { FieldDescriptor } from '../../../../fields/index.ts'
import { plainText, toTranslation } from '../../../../features/entries/shared/translation.ts'

const fields: FieldDescriptor[] = [
  { kind: 'text', name: 'title', label: 'Title' },
  { kind: 'number', name: 'price', label: 'Price' },
  { kind: 'group', name: 'seo', label: 'SEO', fields: [{ kind: 'text', name: 'title', label: 'Title' }, { kind: 'url', name: 'canonical', label: 'Canonical' }] },
  { kind: 'group', name: 'place', label: 'Place', fields: [{ kind: 'number', name: 'lat', label: 'Lat' }] },
  { kind: 'repeater', name: 'faq', label: 'FAQ', fields: [{ kind: 'text', name: 'question', label: 'Question' }, { kind: 'toggle', name: 'open', label: 'Open' }] },
  // A json value (a website page's tree holds every language itself) is never part of a translation.
  { kind: 'json', name: 'content', label: 'Content', check: 'website:tree' }
]

const loaded = {
  title: 'Over ons',
  price: 10,
  seo: { title: 'About', canonical: 'https://example.org' },
  place: { lat: 52 },
  faq: [{ id: 'a', question: 'Wat?', open: true }, { id: 'b', question: 'How?', open: false }],
  content: { version: 2, nodes: [{ id: 't', type: 'text', value: { kind: 'literal', value: { nl: 'Welkom', en: 'Welcome' } } }] }
}
// Loaded in English: the title and the first question still show the Dutch text.
const missing = new Set(['title', 'faq.0.question'])

describe('toTranslation', () => {
  it('sends translatable text only, leaving untouched fallbacks out', () => {
    expect(toTranslation(fields, loaded, loaded, missing)).toEqual({
      seo: { title: 'About' },
      faq: [{ id: 'a' }, { id: 'b', question: 'How?' }]
    })
  })

  it('sends fallback text once the editor changed it', () => {
    const edited = { ...loaded, title: 'About us', faq: [{ ...loaded.faq[0], question: 'What?' }, loaded.faq[1]] }
    const translation = toTranslation(fields, edited, loaded, missing)
    expect(translation.title).toBe('About us')
    expect(translation.faq).toEqual([{ id: 'a', question: 'What?' }, { id: 'b', question: 'How?' }])
  })

  it('skips repeater items that were never saved', () => {
    const added = { ...loaded, faq: [...loaded.faq, { question: 'New' }] }
    expect(toTranslation(fields, added, loaded, missing).faq).toHaveLength(2)
  })
})

describe('plainText', () => {
  it('gives text as it is, and a rich text document with its blocks on lines of their own (decision 0005 point 7.1)', () => {
    expect(plainText('Over ons')).toBe('Over ons')
    expect(plainText(null)).toBe('')
    expect(plainText({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Wie wij zijn' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Een ' }, { type: 'text', marks: [{ type: 'bold' }], text: 'klein' }, { type: 'text', text: ' team.' }] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Eén' }] }] }] }
      ]
    })).toBe(['Wie wij zijn', 'Een klein team.', 'Eén'].join('\n'))
  })
})

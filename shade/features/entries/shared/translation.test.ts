import { describe, expect, it } from 'vitest'
import type { FieldDescriptor } from '../../../fields'
import { toTranslation } from './translation'

const fields: FieldDescriptor[] = [
  { kind: 'text', name: 'title', label: 'Title' },
  { kind: 'number', name: 'price', label: 'Price' },
  { kind: 'group', name: 'seo', label: 'SEO', fields: [{ kind: 'text', name: 'title', label: 'Title' }, { kind: 'url', name: 'canonical', label: 'Canonical' }] },
  { kind: 'group', name: 'place', label: 'Place', fields: [{ kind: 'number', name: 'lat', label: 'Lat' }] },
  { kind: 'repeater', name: 'faq', label: 'FAQ', fields: [{ kind: 'text', name: 'question', label: 'Question' }, { kind: 'toggle', name: 'open', label: 'Open' }] },
  { kind: 'blocks', name: 'content', label: 'Content' }
]

const loaded = {
  title: 'Over ons',
  price: 10,
  seo: { title: 'About', canonical: 'https://example.org' },
  place: { lat: 52 },
  faq: [{ id: 'a', question: 'Wat?', open: true }, { id: 'b', question: 'How?', open: false }],
  content: [{ id: 'h1', type: 'hero', props: { headline: 'Welkom', image: null }, children: [{ id: 't1', type: 'text', props: { body: 'Tekst' } }] }]
}
// Loaded in English: the title, the first question and the headline still show the Dutch text.
const missing = new Set(['title', 'faq.0.question', 'content.0.props.headline'])

describe('toTranslation', () => {
  it('sends translatable text only, leaving untouched fallbacks out', () => {
    expect(toTranslation(fields, loaded, loaded, missing)).toEqual({
      seo: { title: 'About' },
      faq: [{ id: 'a' }, { id: 'b', question: 'How?' }],
      content: { h1: { image: null }, t1: { body: 'Tekst' } }
    })
  })

  it('sends fallback text once the editor changed it', () => {
    const edited = { ...loaded, title: 'About us', faq: [{ ...loaded.faq[0], question: 'What?' }, loaded.faq[1]] }
    const translation = toTranslation(fields, edited, loaded, missing)
    expect(translation.title).toBe('About us')
    expect(translation.faq).toEqual([{ id: 'a', question: 'What?' }, { id: 'b', question: 'How?' }])
  })

  it('sends the items of a block repeater by id, leaving untouched fallbacks out', () => {
    const page = { content: [{ id: 'f1', type: 'faq', props: { items: [{ id: 'x', question: 'Wat?', answer: 'Dit.' }, { id: 'y', question: 'Who?', answer: 'Us.' }] } }] }
    const fallback = new Set(['content.0.props.items.0.question', 'content.0.props.items.0.answer'])
    expect(toTranslation([{ kind: 'blocks', name: 'content', label: 'Content' }], page, page, fallback)).toEqual({
      content: { f1: { items: [{ id: 'x' }, { id: 'y', question: 'Who?', answer: 'Us.' }] } }
    })
  })

  it('skips repeater items that were never saved', () => {
    const added = { ...loaded, faq: [...loaded.faq, { question: 'New' }] }
    expect(toTranslation(fields, added, loaded, missing).faq).toHaveLength(2)
  })
})

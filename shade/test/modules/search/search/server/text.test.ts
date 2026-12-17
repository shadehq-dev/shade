import { describe, expect, it } from 'vitest'
import type { FieldDescriptor } from '../../../../../modules/content/fields/index.ts'
import { configName } from '../../../../../modules/search/search/server/language.ts'
import { highlightOf, rangesOf, splitLastWord } from '../../../../../modules/search/search/server/query.ts'
import { collectParts, MAX_PART_CHARS, plain, richTextToPlain, weightOf } from '../../../../../modules/search/search/server/text.ts'

const fields: FieldDescriptor[] = [
  { kind: 'text', name: 'title', label: 'Title' },
  { kind: 'slug', name: 'slug', label: 'Slug', from: 'title' } as FieldDescriptor,
  { kind: 'textarea', name: 'summary', label: 'Summary' },
  { kind: 'richtext', name: 'body', label: 'Body' },
  { kind: 'email', name: 'contact', label: 'Contact' },
  { kind: 'number', name: 'count', label: 'Count' },
  { kind: 'text', name: 'internal', label: 'Internal', search: false },
  { kind: 'text', name: 'tag', label: 'Tag', search: 'A' },
  { kind: 'group', name: 'seo', label: 'SEO', fields: [{ kind: 'text', name: 'title', label: 'SEO title' }, { kind: 'textarea', name: 'description', label: 'Description' }] },
  { kind: 'group', name: 'quiet', label: 'Quiet', search: false, fields: [{ kind: 'text', name: 'note', label: 'Note' }] } as FieldDescriptor,
  { kind: 'repeater', name: 'items', label: 'Items', fields: [{ kind: 'text', name: 'label', label: 'Label' }] } as FieldDescriptor,
  { kind: 'json', name: 'content', label: 'Content', check: 'x:content' }
]
const none = { jsonText: async () => null }

describe('the text of an entry in search (decision 0008 point 12.3)', () => {
  it('weighs fields by kind: title A, short text B, long text C, the rest not at all', () => {
    expect(weightOf(fields[0]!, true)).toBe('A')
    expect(weightOf(fields[0]!, false)).toBe('B')
    expect(weightOf(fields[1]!, false)).toBe('B')
    expect(weightOf(fields[2]!, false)).toBe('C')
    expect(weightOf(fields[3]!, false)).toBe('C')
    expect(weightOf(fields[4]!, false)).toBeNull()
    expect(weightOf(fields[5]!, false)).toBeNull()
    expect(weightOf(fields[6]!, false)).toBeNull()
    expect(weightOf(fields[7]!, false)).toBe('A')
  })

  it('collects text inside groups and repeaters, best weight first, and leaves out what is off', async () => {
    const parts = await collectParts(fields, {
      title: 'Hello',
      slug: 'hello',
      summary: 'A summary',
      body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'First' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Second' }] }] },
      contact: 'a@example.org',
      count: 4,
      internal: 'hidden',
      tag: 'label',
      seo: { title: 'SEO', description: 'About it' },
      quiet: { note: 'quiet' },
      items: [{ label: 'one' }, { label: 'two' }],
      content: { any: 'thing' }
    }, { titleField: 'title', publicFields: null, ...none })
    expect(parts.map(part => `${part.weight} ${part.field}: ${part.text}`)).toEqual([
      'A title: Hello',
      'A tag: label',
      'B slug: hello',
      'B seo.title: SEO',
      'B items.label: one two',
      'C summary: A summary',
      'C body: First Second',
      'C seo.description: About it'
    ])
  })

  it('takes only the public fields when asked, and a json field only through its plugin', async () => {
    const data = { title: 'Open', summary: 'Closed', content: { a: 1 } }
    const parts = await collectParts(fields, data, { titleField: 'title', publicFields: new Set(['title', 'content']), jsonText: async (field, value) => `json ${field.name} ${JSON.stringify(value)}` })
    expect(parts.map(part => part.field)).toEqual(['title', 'content'])
    expect(parts[1]).toMatchObject({ weight: 'C', text: 'json content {"a":1}' })
    expect((await collectParts(fields, data, { titleField: 'title', publicFields: null, ...none })).map(part => part.field)).toEqual(['title', 'summary'])
  })

  it('cleans control characters and cuts very long text', async () => {
    expect(plain('a\u0000b\u0001c\u0002d')).toBe('a b c d')
    expect(richTextToPlain({ type: 'doc', content: [{ type: 'heading', content: [{ type: 'text', text: 'One' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'two' }] }] })).toBe('One two')
    const [part] = await collectParts(fields, { summary: 'x'.repeat(MAX_PART_CHARS * 2) }, { titleField: null, publicFields: null, ...none })
    expect(part!.text).toHaveLength(MAX_PART_CHARS)
  })
})

describe('languages and highlights', () => {
  it('maps a site language to a configuration, and the others to simple', () => {
    expect(configName('nl')).toBe('dutch')
    expect(configName('en-GB')).toBe('english')
    expect(configName('NB')).toBe('norwegian')
    expect(configName('xx')).toBe('simple')
  })

  it('turns marked text into plain text with ranges, never HTML', () => {
    expect(rangesOf('a \u0001b<i>\u0002 c \u0001d\u0002')).toEqual({ text: 'a b<i> c d', ranges: [[2, 6], [9, 10]] })
    expect(rangesOf('no marks')).toEqual({ text: 'no marks', ranges: [] })
    expect(rangesOf('\u0001\u0002 stray \u0002')).toEqual({ text: ' stray ', ranges: [] })
  })

  it('splits the last word off for a prefix, unless it is left out or inside an open quote', () => {
    expect(splitLastWord('rode abo')).toEqual({ rest: 'rode ', last: 'abo', or: false })
    expect(splitLastWord('rode or gro')).toEqual({ rest: 'rode ', last: 'gro', or: true })
    expect(splitLastWord('abo')).toEqual({ rest: '', last: 'abo', or: false })
    expect(splitLastWord('rode -gro')).toBeNull()
    expect(splitLastWord('"rode gro')).toBeNull()
    expect(splitLastWord('"rode gro"')).toBeNull()
    expect(splitLastWord('"rode appel" gro')).toEqual({ rest: '"rode appel" ', last: 'gro', or: false })
    expect(splitLastWord('rode ')).toBeNull()
    expect(splitLastWord('fie\'')).toBeNull()
    expect(splitLastWord('café')?.last).toBe('café')
  })

  it('keeps the accents of the field in a highlight when the normalised text is as long', () => {
    expect(highlightOf('title', 'Een café', 'Een cafe', 'Een \u0001cafe\u0002')).toEqual({ field: 'title', text: 'Een café', ranges: [[4, 8]] })
    // Longer after normalising (ß → ss): the normalised snippet stands.
    expect(highlightOf('title', 'Straße', 'Strasse', '\u0001Strasse\u0002')).toEqual({ field: 'title', text: 'Strasse', ranges: [[0, 7]] })
  })
})

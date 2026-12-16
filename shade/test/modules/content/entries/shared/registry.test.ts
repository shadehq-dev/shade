import type { FieldDescriptor } from '../../../../../modules/content/fields/index.ts'
import { describe, expect, it } from 'vitest'
import { builtinCollections } from '../../../../../modules/content/entries/shared/builtin/index.ts'
import { defineCollection, type CollectionConfig } from '../../../../../modules/content/entries/shared/define.ts'
import { validateCollections } from '../../../../../modules/content/entries/shared/registry.ts'

const make = (slug: string, fields: readonly FieldDescriptor[], extra: Partial<CollectionConfig> = {}): CollectionConfig =>
  defineCollection({ slug, labels: { singular: slug, plural: slug }, fields, ...extra })

const problems = (collections: readonly CollectionConfig[]) => {
  try {
    validateCollections(collections)
    return ''
  } catch (error) {
    return (error as Error).message
  }
}

describe('validateCollections', () => {
  it('accepts the built-in collections', () => {
    expect(problems(builtinCollections)).toBe('')
  })

  it('refuses an access list naming a verb or role that does not exist, before any permission is registered', () => {
    const message = problems([make('news', [], { access: { editor: ['publsh'], viewer: ['read'] } as never })])
    expect(message).toContain('access.editor names the verb "publsh"')
    expect(message).toContain('access names the role "viewer"')
  })

  it('checks slugs: kebab-case, unique, not reserved', () => {
    const message = problems([make('Team_Members', []), make('news', []), make('news', []), make('media', [])])
    expect(message).toContain('"Team_Members": slug must be kebab-case')
    expect(message).toContain('"news": duplicate slug')
    expect(message).toContain('"media": slug "media" is reserved')
  })

  it('checks field names, including clashes between group members and top-level fields', () => {
    const message = problems([make('posts', [
      { kind: 'text', name: 'Title', label: 'x' },
      { kind: 'text', name: 'status', label: 'x' },
      { kind: 'text', name: 'seoTitle', label: 'x' },
      { kind: 'group', name: 'seo', label: 'SEO', fields: [{ kind: 'text', name: 'title', label: 'x' }] }
    ])])
    expect(message).toContain('field "Title": name must be camelCase')
    expect(message).toContain('field "status": "status" is a reserved name')
    expect(message).toContain('field "seo.title": name clashes with another field ("seo_title")')
  })

  it('allows the same names in a repeater (its own table)', () => {
    expect(problems([make('posts', [
      { kind: 'text', name: 'title', label: 'x' },
      { kind: 'repeater', name: 'items', label: 'x', fields: [{ kind: 'text', name: 'title', label: 'x' }] }
    ])])).toBe('')
  })

  it('checks relations', () => {
    const message = problems([
      make('posts', [
        { kind: 'relation', name: 'author', label: 'x', to: 'people' },
        { kind: 'relation', name: 'site', label: 'x', to: 'navigation' }
      ]),
      make('navigation', [], { singleton: true })
    ])
    expect(message).toContain('relation to unknown collection "people"')
    expect(message).toContain('singletons cannot be relation targets')
  })

  it('only lets fields that can hold text per language be translatable', () => {
    const message = problems([make('events', [
      { kind: 'text', name: 'title', label: 'x', translatable: false },
      { kind: 'url', name: 'website', label: 'x', translatable: true },
      { kind: 'number', name: 'seats', label: 'x', translatable: true },
      { kind: 'group', name: 'place', label: 'x', fields: [{ kind: 'date', name: 'day', label: 'x', translatable: true }] }
    ])])
    expect(message).toContain('field "seats": number fields cannot be translated')
    expect(message).toContain('field "place.day": date fields cannot be translated')
    expect(message).not.toContain('"title"')
    expect(message).not.toContain('"website"')
  })

  it('refuses required on groups and toggles, and defaults that are not valid values', () => {
    const message = problems([make('events', [
      { kind: 'toggle', name: 'online', label: 'x', required: true },
      { kind: 'group', name: 'place', label: 'x', required: true, fields: [{ kind: 'text', name: 'city', label: 'x', required: true }] },
      { kind: 'select', name: 'size', label: 'x', options: [{ label: 'S', value: 's' }], defaultValue: 'xl' },
      { kind: 'number', name: 'seats', label: 'x', max: 10, defaultValue: 20 },
      { kind: 'text', name: 'title', label: 'x', defaultValue: 'Nieuw' }
    ])])
    expect(message).toContain('field "online": required has no effect on a toggle field')
    expect(message).toContain('field "place": required has no effect on a group field')
    expect(message).not.toContain('"place.city"')
    expect(message).toContain('field "size": defaultValue is not a valid select value')
    expect(message).toContain('field "seats": defaultValue is not a valid number value')
    expect(message).not.toContain('"title"')
  })

  it('checks titleField, slugField, indexes, listColumns and publicApi.fields', () => {
    const message = problems([make('posts', [
      { kind: 'number', name: 'rank', label: 'x' },
      { kind: 'slug', name: 'slug', label: 'x' },
      { kind: 'repeater', name: 'items', label: 'x', fields: [], index: true }
    ], {
      titleField: 'rank',
      slugField: 'slug',
      indexes: [{ fields: ['items'] }, { fields: ['slug'], where: { items: true, rank: Number.NaN } as never }],
      admin: { listColumns: ['nope'], section: 'shop' as never },
      publicApi: { fields: ['missing'] }
    })])
    expect(message).toContain('titleField "rank" must be a text or slug field')
    expect(message).toContain('slugField "slug" should be unique')
    expect(message).toContain('index/unique is only allowed on scalar fields')
    expect(message).toContain('indexes reference "items"')
    expect(message).toContain('an index\'s where references "items", which is not a top-level scalar field')
    expect(message).toContain('an index\'s where gives "rank" a value that is not a text, a number or on/off')
    expect(message).toContain('listColumns references unknown field "nope"')
    expect(message).toContain('admin.section "shop" is not one of the sidebar')
    expect(message).toContain('publicApi.fields references unknown field "missing"')
  })

  it('checks a json field: a check named <plugin>:<name>, no required or default, a valueType of a name and a module', () => {
    const message = problems([make('cards', [
      { kind: 'json', name: 'good', label: 'x', check: 'cards-plugin:card', valueType: { name: 'Card', from: '../shared/card' } },
      { kind: 'json', name: 'nameless', label: 'x', check: 'card' },
      { kind: 'json', name: 'demanding', label: 'x', check: 'cards-plugin:card', required: true, defaultValue: {} },
      { kind: 'json', name: 'typed', label: 'x', check: 'cards-plugin:card', valueType: { name: 'Card; import x', from: 'x' } }
    ])])
    expect(message).not.toContain('field "good"')
    expect(message).toContain('field "nameless": check must name a plugin\'s field check, as <plugin>:<name>')
    expect(message).toContain('field "demanding": required has no effect on a json field')
    expect(message).toContain('field "demanding": a json field has no defaultValue')
    expect(message).toContain('field "typed": valueType is { name, from }')
  })

  it('checks AI writes', () => {
    const message = problems([make('landing', [
      { kind: 'json', name: 'content', label: 'x', check: 'website:tree' }
    ], { drafts: false, ai: { read: true, write: true } })])
    expect(message).toContain('ai.write requires drafts')
    // The ai option without the ai role's grants would be refused by every MCP tool.
    expect(message).toContain('"landing": the ai option needs access.ai to grant read, create, update')
  })

  it('refuses tables that clash across collections or exceed 63 bytes', () => {
    const message = problems([
      make('team', [{ kind: 'repeater', name: 'members', label: 'x', fields: [] }]),
      make('team-members', []),
      make('x', [{ kind: 'repeater', name: 'a'.repeat(70), label: 'x', fields: [] }])
    ])
    expect(message).toContain('table "team_members" clashes with collection "team"')
    expect(message).toContain('longer than 63 bytes')
  })
})

describe('validateCollections: search weights, named fields, item pages, templates, linkable and the ai grants', () => {
  const title = { kind: 'text', name: 'title', label: 'x' } as const
  const slug = { kind: 'slug', name: 'slug', label: 'x', unique: true } as const

  interface Case {
    name: string
    collection: CollectionConfig
    /** What the message says, none when the model is valid. */
    problems: string[]
  }

  const cases: Case[] = [
    { name: 'a search weight on a text field', collection: make('posts', [{ ...title, search: 'B' }]), problems: [] },
    { name: 'search turned off on a field that holds no text', collection: make('posts', [title, { kind: 'number', name: 'rank', label: 'x', search: false }]), problems: [] },
    { name: 'a search weight that is not A to D', collection: make('posts', [{ ...title, search: 'Z' as never }]), problems: ['field "title": search must be A, B, C, D or false'] },
    { name: 'a search weight on a field that holds no text', collection: make('posts', [{ kind: 'number', name: 'rank', label: 'x', search: 'A' }]), problems: ['field "rank": a number field holds no text to search: use search: false or leave it out'] },
    { name: 'a titleField that is no top-level field', collection: make('posts', [title], { titleField: 'ghost' as never }), problems: ['titleField "ghost" is not a top-level field'] },
    { name: 'a slugField that is no top-level field', collection: make('posts', [title], { slugField: 'ghost' as never }), problems: ['slugField "ghost" is not a top-level field'] },
    { name: 'a public API without a list of fields, and one that names a field', collection: make('posts', [title], { publicApi: {} }), problems: [] },
    { name: 'a public API that names a top-level field', collection: make('posts', [title], { publicApi: { fields: ['title'] } }), problems: [] },
    { name: 'item pages with a slug field and a public API', collection: make('posts', [title, slug], { slugField: 'slug', publicApi: {}, itemPages: true }), problems: [] },
    { name: 'item pages without a slug field', collection: make('posts', [title], { publicApi: {}, itemPages: true }), problems: ['itemPages needs a slugField and publicApi, and no singleton'] },
    { name: 'item pages without a public API', collection: make('posts', [title, slug], { slugField: 'slug', publicApi: false, itemPages: true }), problems: ['itemPages needs a slugField and publicApi, and no singleton'] },
    { name: 'item pages on a singleton', collection: make('posts', [title, slug], { slugField: 'slug', publicApi: {}, singleton: true, itemPages: true }), problems: ['itemPages needs a slugField and publicApi, and no singleton'] },
    { name: 'templates over a text field and a slug field', collection: make('posts', [title, slug], { templates: { collection: 'title', path: 'slug' } }), problems: [] },
    { name: 'templates whose collection field is no text field', collection: make('posts', [title, slug], { templates: { collection: 'slug', path: 'slug' } }), problems: ['templates.collection "slug" must be a top-level text field'] },
    { name: 'templates whose path field is no slug field', collection: make('posts', [title, slug], { templates: { collection: 'title', path: 'title' } }), problems: ['templates.path "title" must be a top-level slug field'] },
    { name: 'templates over fields that do not exist', collection: make('posts', [title], { templates: { collection: 'ghost' as never, path: 'phantom' as never } }), problems: ['templates.collection "ghost" must be a top-level text field', 'templates.path "phantom" must be a top-level slug field'] },
    { name: 'a sidebar section', collection: make('posts', [title], { admin: { section: 'website' } }), problems: [] },
    { name: 'the Inbox as a sidebar section', collection: make('posts', [title], { admin: { section: 'inbox' } }), problems: ['admin.section "inbox" is one row, of what waits in the inbox sources: a collection is not listed there'] },
    { name: 'linkable with a public API', collection: make('posts', [title], { publicApi: {}, linkable: true }), problems: [] },
    { name: 'linkable without a public API', collection: make('posts', [title], { publicApi: false, linkable: true }), problems: ['linkable needs publicApi, and no singleton'] },
    { name: 'linkable on a singleton', collection: make('posts', [title], { publicApi: {}, singleton: true, linkable: true }), problems: ['linkable needs publicApi, and no singleton'] },
    { name: 'the ai option for reading with its grant', collection: make('posts', [title], { ai: { read: true, write: false }, access: { ai: ['read'] } }), problems: [] },
    { name: 'the ai option for writing with its grants', collection: make('posts', [title], { ai: { read: false, write: true }, access: { ai: ['create', 'update'] } }), problems: [] },
    { name: 'the ai option for writing without its update grant', collection: make('posts', [title], { ai: { read: false, write: true }, access: { ai: ['create'] } }), problems: ['the ai option needs access.ai to grant update'] },
    { name: 'the ai option for reading without grants', collection: make('posts', [title], { ai: { read: true, write: false } }), problems: ['the ai option needs access.ai to grant read'] }
  ]

  it.each(cases)('$name', ({ collection, problems: expected }) => {
    const message = problems([collection])
    if (!expected.length) expect(message).toBe('')
    else expect(message.split('\n').slice(1)).toEqual(expected.map(text => expect.stringContaining(text)))
  })
})

import type { FieldDescriptor } from '../../../../fields/index.ts'
import { describe, expect, it } from 'vitest'
import { builtinCollections } from '../../../../features/entries/shared/builtin/index.ts'
import { defineCollection, type CollectionConfig } from '../../../../features/entries/shared/define.ts'
import { validateCollections } from '../../../../features/entries/shared/registry.ts'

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
      admin: { listColumns: ['nope'] },
      publicApi: { fields: ['missing'] }
    })])
    expect(message).toContain('titleField "rank" must be a text or slug field')
    expect(message).toContain('slugField "slug" should be unique')
    expect(message).toContain('index/unique is only allowed on scalar fields')
    expect(message).toContain('indexes reference "items"')
    expect(message).toContain('an index\'s where references "items", which is not a top-level scalar field')
    expect(message).toContain('an index\'s where gives "rank" a value that is not a text, a number or on/off')
    expect(message).toContain('listColumns references unknown field "nope"')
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

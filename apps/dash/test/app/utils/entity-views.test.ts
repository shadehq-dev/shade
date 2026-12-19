import { describe, expect, it } from 'vitest'
import type { EntityDescriptor, EntityListFilter } from '@shadestack/core/schema'
import { entityCellText, entityQueryOf, entityWhereOf, fieldsByPath } from '../../../app/utils/entity-views.ts'

/*
 * The pure parts of the generated admin views (RS5e: EntityList, EntityForm), on a descriptor like the test entity's
 * (shade/test/testing/fixtures/entities.ts): a group flattened to dotted paths, a select with choices, a toggle.
 */

const descriptor = {
  module: 'test-entities',
  name: 'widgets',
  path: '/api/test-entities/widgets',
  labels: { singular: 'Widget', plural: 'Widgets' },
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true },
    { kind: 'toggle', name: 'published', label: 'Published' },
    { kind: 'select', name: 'kind', label: 'Kind', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }] },
    { kind: 'group', name: 'seo', label: 'SEO', fields: [{ kind: 'text', name: 'heading', label: 'SEO heading' }] }
  ],
  list: {
    columns: [
      { path: 'title', label: 'Title', kind: 'text' },
      { path: 'published', label: 'Published', kind: 'toggle' },
      { path: 'kind', label: 'Kind', kind: 'select' },
      { path: 'seo.heading', label: 'SEO heading', kind: 'text' }
    ],
    search: true,
    filters: [
      { path: 'title', label: 'Title', kind: 'text', type: 'text' },
      { path: 'published', label: 'Published', kind: 'toggle', type: 'boolean' },
      { path: 'kind', label: 'Kind', kind: 'select', type: 'text', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }] }
    ],
    sorts: ['title', 'published', 'kind', 'seo.heading', 'createdAt', 'updatedAt', 'id']
  },
  trash: true,
  permissions: { read: 'test-entities.widgets.read', create: 'test-entities.widgets.create', update: 'test-entities.widgets.update', delete: 'test-entities.widgets.delete' }
} as unknown as EntityDescriptor

const t = (key: string) => key

describe('the generated admin views’ pure parts (RS5e)', () => {
  it('maps the descriptor’s fields by dotted path, the group’s flattened', () => {
    const byPath = fieldsByPath(descriptor)
    expect([...byPath.keys()]).toEqual(['title', 'published', 'kind', 'seo', 'seo.heading'])
    expect(byPath.get('seo.heading')?.label).toBe('SEO heading')
  })

  it('renders a cell with the field kind’s own list cell: a select as its choice’s label, a toggle as Yes/No', () => {
    const byPath = fieldsByPath(descriptor)
    const kind = descriptor.list.columns[2]!
    expect(entityCellText(kind, byPath.get('kind'), 'a', t)).toBe('A')
    const toggle = descriptor.list.columns[1]!
    expect(entityCellText(toggle, byPath.get('published'), true, t)).toBe('entries.values.yes')
    expect(entityCellText(toggle, byPath.get('published'), false, t)).toBe('entries.values.no')
    const title = descriptor.list.columns[0]!
    expect(entityCellText(title, byPath.get('title'), 'Alpha', t)).toBe('Alpha')
    expect(entityCellText(title, byPath.get('title'), null, t)).toBe('')
  })

  it('builds the `where` of the filters: contains for text, eq for select and toggle, empty inputs left out', () => {
    const filters = descriptor.list.filters as readonly EntityListFilter[]
    expect(entityWhereOf({ title: 'amm', kind: 'a', published: false }, filters)).toEqual({
      title: { contains: 'amm' },
      kind: { eq: 'a' },
      published: { eq: false }
    })
    expect(entityWhereOf({ title: '', kind: undefined }, filters)).toEqual({})
  })

  it('builds the list’s query string: `where` as JSON, the empty parts left out', () => {
    expect(entityQueryOf({ search: 'amm', where: { kind: { eq: 'a' } }, sort: '-createdAt', after: 'cursor', limit: 20 })).toEqual({
      search: 'amm',
      where: JSON.stringify({ kind: { eq: 'a' } }),
      sort: '-createdAt',
      after: 'cursor',
      limit: '20'
    })
    expect(entityQueryOf({ limit: 20 })).toEqual({ limit: '20' })
  })
})

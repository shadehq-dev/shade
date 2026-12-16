import type { FieldDescriptor } from '../../../../../modules/content/fields/index.ts'
import { describe, expect, it } from 'vitest'
import { loadData, toColumns } from '../../../../../modules/content/entries/server/mapping.ts'
import type { Side } from '../../../../../modules/content/entries/server/model.ts'

// Fields without repeaters or many relations need no child tables, so loadData runs no queries.
const side = { kind: 'main', table: {}, children: {} } as unknown as Side
const noDb = undefined as never

const fields: readonly FieldDescriptor[] = [
  { kind: 'text', name: 'name', label: 'Name' },
  { kind: 'number', name: 'age', label: 'Age' },
  { kind: 'number', name: 'rate', label: 'Rate', decimals: 2 },
  { kind: 'toggle', name: 'active', label: 'Active' },
  { kind: 'date', name: 'born', label: 'Born' },
  { kind: 'date', name: 'seenAt', label: 'Seen', time: true },
  { kind: 'image', name: 'photo', label: 'Photo' },
  { kind: 'relation', name: 'manager', label: 'Manager', to: 'team-members' },
  { kind: 'link', name: 'cta', label: 'CTA' },
  { kind: 'group', name: 'seo', label: 'SEO', fields: [{ kind: 'text', name: 'metaTitle', label: 'Title' }, { kind: 'link', name: 'canonical', label: 'Canonical' }] }
]

const ID = '0b5f6f5e-3c1a-4c7a-9a1e-2d4b8f1c0a11'

describe('row ↔ data mapping', () => {
  it('maps every column kind to generated property names', () => {
    const row = toColumns(fields, {
      name: 'Ann',
      age: 41,
      rate: 12.5,
      active: true,
      born: '1985-04-02',
      seenAt: '2026-10-07T10:00:00.000Z',
      photo: { mediaId: ID },
      manager: ID,
      cta: { kind: 'entry', collection: 'pages', id: ID, anchor: 'team', newTab: true },
      seo: { metaTitle: 'Ann', canonical: { kind: 'url', url: 'https://example.com', newTab: false } }
    })
    expect(row).toEqual({
      name: 'Ann',
      age: 41,
      rate: '12.5',
      active: true,
      born: '1985-04-02',
      seenAt: new Date('2026-10-07T10:00:00.000Z'),
      photoId: ID,
      managerId: ID,
      ctaKind: 'entry', ctaCollection: 'pages', ctaEntryId: ID, ctaUrl: null, ctaAnchor: 'team', ctaNewTab: true,
      seoMetaTitle: 'Ann',
      seoCanonicalKind: 'url', seoCanonicalCollection: null, seoCanonicalEntryId: null, seoCanonicalUrl: 'https://example.com', seoCanonicalAnchor: null, seoCanonicalNewTab: false
    })
  })

  it('round-trips through the database shapes (numeric as string, timestamps as Date)', async () => {
    const data = {
      name: 'Ann',
      age: 41,
      rate: 12.5,
      active: true,
      born: '1985-04-02',
      seenAt: '2026-10-07T10:00:00.000Z',
      photo: { mediaId: ID },
      manager: ID,
      cta: { kind: 'entry', collection: 'pages', id: ID, anchor: 'team', newTab: true },
      seo: { metaTitle: 'Ann', canonical: { kind: 'url', url: 'https://example.com', newTab: false } }
    }
    const [back] = await loadData(noDb, side, fields, [{ id: ID, ...toColumns(fields, data) }])
    expect(back).toEqual(data)
  })

  it('maps empty values to null (toggles to false) and back', async () => {
    const row = toColumns(fields, {})
    expect(row).toMatchObject({ name: null, age: null, active: false, photoId: null, managerId: null, ctaKind: null, ctaNewTab: false })
    const [back] = await loadData(noDb, side, fields, [{ id: ID, ...row }])
    expect(back).toEqual({
      name: null, age: null, rate: null, active: false, born: null, seenAt: null, photo: null, manager: null, cta: null,
      seo: { metaTitle: null, canonical: null }
    })
  })
})

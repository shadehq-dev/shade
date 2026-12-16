import { describe, expect, it } from 'vitest'
import { defineCollection } from '../../../../../modules/content/entries/shared/define.ts'
import { buildEntrySchema } from '../../../../../modules/content/entries/shared/zod.ts'

const ID = '0b5f6f5e-3c1a-4c7a-9a1e-2d4b8f1c0a11'

// Collections shaped like a site's (the built-in collections are forms only, decision 0012).
const link = [{ kind: 'text', name: 'label', label: 'Label', required: true }, { kind: 'link', name: 'link', label: 'Link', required: true }] as const
const pagesCollection = defineCollection({
  slug: 'pages',
  labels: { singular: 'Page', plural: 'Pages' },
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true },
    { kind: 'slug', name: 'slug', label: 'Slug', required: true, allowEmpty: true, unique: true },
    { kind: 'group', name: 'seo', label: 'SEO', fields: [{ kind: 'text', name: 'title', label: 'SEO title' }, { kind: 'image', name: 'image', label: 'Image' }, { kind: 'toggle', name: 'noindex', label: 'Hide' }] },
    { kind: 'json', name: 'content', label: 'Content', check: 'website:tree' }
  ]
})
const navigationCollection = defineCollection({
  slug: 'navigation',
  labels: { singular: 'Navigation', plural: 'Navigation' },
  singleton: true,
  fields: [{ kind: 'repeater', name: 'items', label: 'Items', fields: [...link, { kind: 'repeater', name: 'children', label: 'Children', fields: link }] }]
})
const footerCollection = defineCollection({
  slug: 'footer',
  labels: { singular: 'Footer', plural: 'Footer' },
  singleton: true,
  fields: [{ kind: 'repeater', name: 'social', label: 'Social', fields: [{ kind: 'select', name: 'platform', label: 'Platform', required: true, options: [{ label: 'X', value: 'x' }] }, { kind: 'url', name: 'url', label: 'URL', required: true }] }]
})

const people = defineCollection({
  slug: 'people',
  labels: { singular: 'Person', plural: 'People' },
  fields: [
    { kind: 'text', name: 'name', label: 'Name', required: true, maxLength: 20 },
    { kind: 'email', name: 'email', label: 'Email' },
    { kind: 'url', name: 'site', label: 'Site' },
    { kind: 'url', name: 'path', label: 'Path', allowRelative: true },
    { kind: 'number', name: 'age', label: 'Age', min: 0, max: 150 },
    { kind: 'number', name: 'rate', label: 'Rate', decimals: 2 },
    { kind: 'toggle', name: 'active', label: 'Active' },
    { kind: 'date', name: 'born', label: 'Born' },
    { kind: 'date', name: 'seenAt', label: 'Seen', time: true },
    { kind: 'select', name: 'size', label: 'Size', options: [{ label: 'S', value: 's' }, { label: 'M', value: 'm' }], defaultValue: 'm' },
    { kind: 'relation', name: 'manager', label: 'Manager', to: 'people' },
    { kind: 'relation', name: 'skills', label: 'Skills', to: 'skills', many: true, required: true },
    { kind: 'image', name: 'photo', label: 'Photo' },
    { kind: 'group', name: 'address', label: 'Address', fields: [{ kind: 'text', name: 'city', label: 'City', required: true }] },
    { kind: 'repeater', name: 'phones', label: 'Phones', min: 1, max: 2, fields: [{ kind: 'text', name: 'number', label: 'Number', required: true }] }
  ]
})

const parse = (mode: 'draft' | 'publish' | 'patch', data: unknown) => buildEntrySchema(people, mode).safeParse(data)
const issuePaths = (mode: 'draft' | 'publish' | 'patch', data: unknown) => {
  const result = parse(mode, data)
  return result.success ? [] : result.error.issues.map(issue => issue.path.join('.'))
}

const complete = {
  name: 'Ann',
  skills: [ID],
  address: { city: 'Utrecht' },
  phones: [{ number: '06' }]
}

describe('buildEntrySchema', () => {
  it('fills defaults for a draft: null for optional fields, [] for lists, false for toggles, defaultValue', () => {
    const result = parse('draft', {})
    expect(result.success).toBe(true)
    expect(result.data).toEqual({
      name: null, email: null, site: null, path: null, age: null, rate: null, active: false, born: null, seenAt: null,
      size: 'm', manager: null, skills: [], photo: null, address: { city: null }, phones: []
    })
  })

  it('enforces required fields, lists and repeater min only when publishing', () => {
    expect(issuePaths('publish', {}).sort()).toEqual(['address.city', 'name', 'phones', 'skills'].sort())
    expect(issuePaths('publish', { ...complete, name: '   ' })).toEqual(['name'])
    expect(parse('publish', complete).success).toBe(true)
    expect(parse('draft', { name: null, phones: [] }).success).toBe(true)
  })

  it('checks formats in every mode', () => {
    for (const mode of ['draft', 'publish', 'patch'] as const) {
      const bad = {
        ...complete,
        email: 'nope',
        site: 'javascript:alert(1)',
        age: 1.5,
        rate: 1.234,
        born: '2026-13-01',
        seenAt: '2026-01-01',
        size: 'xl',
        manager: 'not-an-id',
        name: 'x'.repeat(21)
      }
      expect(issuePaths(mode, bad).sort()).toEqual(['age', 'born', 'email', 'manager', 'name', 'rate', 'seenAt', 'site', 'size'].sort())
    }
    expect(parse('draft', { path: '/about', site: 'https://example.com', rate: 1.25, seenAt: '2026-01-01T10:00:00+01:00' }).success).toBe(true)
  })

  it('rejects unknown keys at every level', () => {
    expect(issuePaths('draft', { extra: 1 })).toEqual([''])
    expect(issuePaths('draft', { address: { city: 'x', zip: '1' } })).toEqual(['address'])
    expect(issuePaths('draft', { phones: [{ number: '1', note: 'x' }] })).toEqual(['phones.0'])
  })

  it('trims text, limits repeaters and refuses duplicate relation ids', () => {
    expect(parse('draft', { name: '  Ann ' }).data?.name).toBe('Ann')
    expect(issuePaths('draft', { phones: [{ number: '1' }, { number: '2' }, { number: '3' }] })).toEqual(['phones'])
    expect(issuePaths('draft', { skills: [ID, ID] })).toEqual(['skills'])
  })

  it('patch leaves missing fields missing and checks the provided ones', () => {
    const result = parse('patch', { name: 'Bo' })
    expect(result.data).toEqual({ name: 'Bo' })
    expect(issuePaths('patch', { age: -1 })).toEqual(['age'])
  })

  it('never shares default objects between parses', () => {
    const a = parse('draft', {}).data as { skills: string[] }
    a.skills.push(ID)
    expect((parse('draft', {}).data as { skills: string[] }).skills).toEqual([])
  })

  it('validates collections shaped like a site', () => {
    const page = buildEntrySchema(pagesCollection, 'publish').safeParse({ title: 'Home', slug: '', content: { version: 2, nodes: [] } })
    expect(page.success).toBe(true)
    expect(page.data?.seo).toEqual({ title: null, image: null, noindex: false })

    const navigation = buildEntrySchema(navigationCollection, 'publish').safeParse({
      items: [{ label: 'Docs', link: { kind: 'url', url: '/docs' }, children: [{ label: 'API', link: { kind: 'entry', collection: 'pages', id: ID } }] }]
    })
    expect(navigation.success).toBe(true)

    const footer = buildEntrySchema(footerCollection, 'publish').safeParse({ social: [{ platform: 'myspace', url: 'https://x' }] })
    expect(footer.success).toBe(false)
  })

  it('refuses an empty rich text and an empty slug for required fields when publishing', () => {
    const articles = defineCollection({
      slug: 'articles',
      labels: { singular: 'Article', plural: 'Articles' },
      fields: [
        { kind: 'slug', name: 'slug', label: 'Slug', required: true },
        { kind: 'richtext', name: 'body', label: 'Body', required: true }
      ]
    })
    const paths = (mode: 'draft' | 'publish', data: unknown) => {
      const result = buildEntrySchema(articles, mode).safeParse(data)
      return result.success ? [] : result.error.issues.map(issue => issue.path.join('.'))
    }
    const empty = { type: 'doc', content: [{ type: 'paragraph' }, { type: 'paragraph', content: [{ type: 'text', text: '  ' }] }] }
    expect(paths('publish', { slug: '', body: empty }).sort()).toEqual(['body', 'slug'])
    expect(paths('draft', { slug: '', body: empty })).toEqual([])
    expect(paths('publish', { slug: 'a', body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hoi' }] }] } })).toEqual([])
    // The home page: a required slug that may be empty.
    expect(buildEntrySchema(pagesCollection, 'publish').safeParse({ title: 'Home', slug: '' }).error?.issues.map(issue => issue.path.join('.')) ?? []).not.toContain('slug')
  })
})

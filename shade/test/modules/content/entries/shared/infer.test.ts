import { describe, expectTypeOf, it } from 'vitest'
import { jsonValueType, type ImageValue, type LinkValue } from '../../../../../modules/content/fields/index.ts'
import { defineCollection, type EntryData } from '../../../../../modules/content/entries/shared/index.ts'

/** A module's own type for a json field's value (the website module's is its node tree). */
interface ProbeTree { version: number, nodes: unknown[] }

export const teamMembers = defineCollection({
  slug: 'team-members',
  labels: { singular: 'Team member', plural: 'Team members' },
  fields: [
    { kind: 'text', name: 'name', label: 'Name', required: true },
    { kind: 'email', name: 'email', label: 'Email' },
    { kind: 'select', name: 'seniority', label: 'Seniority', options: [{ label: 'Junior', value: 'junior' }, { label: 'Senior', value: 'senior' }] },
    { kind: 'relation', name: 'department', label: 'Department', to: 'departments' },
    { kind: 'relation', name: 'skills', label: 'Skills', to: 'skills', many: true },
    { kind: 'repeater', name: 'links', label: 'Links', fields: [{ kind: 'url', name: 'url', label: 'URL', required: true }] },
    { kind: 'toggle', name: 'active', label: 'Active' }
  ]
})

/** Collections shaped like a site's (decision 0012: the built-in collections are forms only). */
const link = [{ kind: 'text', name: 'label', label: 'Label', required: true }, { kind: 'link', name: 'link', label: 'Link', required: true }] as const
export const pages = defineCollection({
  slug: 'pages',
  labels: { singular: 'Page', plural: 'Pages' },
  fields: [
    { kind: 'group', name: 'seo', label: 'SEO', fields: [{ kind: 'image', name: 'image', label: 'Image' }] },
    { kind: 'json', name: 'content', label: 'Content', check: 'website:tree', valueType: jsonValueType<ProbeTree>('ProbeTree', './probe-tree') },
    { kind: 'json', name: 'extra', label: 'Extra', check: 'website:extra' }
  ]
})
export const navigation = defineCollection({
  slug: 'navigation',
  labels: { singular: 'Navigation', plural: 'Navigation' },
  singleton: true,
  fields: [{ kind: 'repeater', name: 'items', label: 'Items', fields: [...link, { kind: 'repeater', name: 'children', label: 'Children', fields: link }] }]
})
export const footer = defineCollection({
  slug: 'footer',
  labels: { singular: 'Footer', plural: 'Footer' },
  singleton: true,
  fields: [{ kind: 'repeater', name: 'social', label: 'Social', fields: [{ kind: 'select', name: 'platform', label: 'Platform', required: true, options: [{ label: 'X', value: 'x' }, { label: 'GitHub', value: 'github' }] }] }]
})

describe('EntryData', () => {
  it('infers entry data from field definitions', () => {
    expectTypeOf<EntryData<typeof teamMembers>>().toEqualTypeOf<{
      name: string
      email: string | null
      seniority: 'junior' | 'senior' | null
      department: string | null
      skills: string[]
      links: { url: string }[]
      active: boolean
    }>()
  })

  it('infers json values by their valueType, groups, nested repeaters with links and selects', () => {
    expectTypeOf<EntryData<typeof pages>['content']>().toEqualTypeOf<ProbeTree | null>()
    expectTypeOf<EntryData<typeof pages>['extra']>().toEqualTypeOf<unknown>()
    expectTypeOf<EntryData<typeof pages>['seo']['image']>().toEqualTypeOf<ImageValue | null>()
    expectTypeOf<EntryData<typeof navigation>['items'][number]['children'][number]['link']>().toEqualTypeOf<LinkValue>()
    expectTypeOf<EntryData<typeof footer>['social'][number]['platform']>()
      .toEqualTypeOf<'x' | 'github'>()
  })
})

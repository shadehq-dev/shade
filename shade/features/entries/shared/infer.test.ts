import { describe, expectTypeOf, it } from 'vitest'
import type { BlockTree } from '../../../blocks/types'
import type { ImageValue, LinkValue } from '../../../fields'
import { defineCollection, type EntryData } from './index'
import type { footerCollection, navigationCollection, pagesCollection } from './builtin'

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

  it('infers the built-in collections', () => {
    expectTypeOf<EntryData<typeof pagesCollection>['content']>().toEqualTypeOf<BlockTree>()
    expectTypeOf<EntryData<typeof pagesCollection>['seo']['image']>().toEqualTypeOf<ImageValue | null>()
    expectTypeOf<EntryData<typeof navigationCollection>['items'][number]['children'][number]['link']>().toEqualTypeOf<LinkValue>()
    expectTypeOf<EntryData<typeof footerCollection>['social'][number]['platform']>()
      .toEqualTypeOf<'facebook' | 'instagram' | 'linkedin' | 'x' | 'youtube' | 'tiktok' | 'github' | 'mastodon'>()
  })
})

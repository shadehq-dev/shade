import { describe, expect, it } from 'vitest'
import * as z from 'zod'
import { defineCollection } from '../../../../../modules/content/entries/shared/define.ts'
import { publishedDataSchema } from '../../../../../modules/content/entries/shared/zod.ts'

const ID = '0b5f6f5e-3c1a-4c7a-9a1e-2d4b8f1c0a11'

const team = defineCollection({
  slug: 'team',
  labels: { singular: 'Team member', plural: 'Team' },
  fields: [
    { kind: 'text', name: 'name', label: 'Name', required: true },
    { kind: 'email', name: 'email', label: 'Email' },
    { kind: 'toggle', name: 'lead', label: 'Lead' },
    { kind: 'relation', name: 'office', label: 'Office', to: 'offices', required: true },
    { kind: 'relation', name: 'projects', label: 'Projects', to: 'projects', many: true },
    { kind: 'group', name: 'card', label: 'Card', fields: [{ kind: 'relation', name: 'photo', label: 'Photo', to: 'photos' }] },
    { kind: 'text', name: 'notes', label: 'Notes' }
  ],
  publicApi: { fields: ['name', 'email', 'lead', 'office', 'projects', 'card'] }
})

/*
 * What a collection's published data looks like in the content API's answers (KA17, decision 0003 point 16): only
 * `publicApi.fields`, as it was published; a relation is an id, or with `depth` the related entry, null when it is not
 * published.
 */
describe('publishedDataSchema', () => {
  const schema = publishedDataSchema(team)

  it('leaves out the fields the public API does not show', () => {
    const json = z.toJSONSchema(schema, { io: 'output', unrepresentable: 'any' }) as { properties: Record<string, unknown>, required: string[] }
    expect(Object.keys(json.properties)).toEqual(['name', 'email', 'lead', 'office', 'projects', 'card'])
    expect(json.required).toEqual(['name', 'email', 'lead', 'office', 'projects', 'card'])
  })

  it('takes a relation as an id or, with depth, the related entry, null when that is not published', () => {
    const populated = { id: ID, collection: 'offices', data: { city: 'Utrecht' } }
    const base = { name: 'Ada', email: null, lead: false, projects: [], card: { photo: null } }
    expect(schema.safeParse({ ...base, office: ID }).success).toBe(true)
    expect(schema.safeParse({ ...base, office: populated, projects: [ID, populated], card: { photo: populated } }).success).toBe(true)
    expect(schema.safeParse({ ...base, office: null }).success).toBe(true)
    expect(schema.safeParse({ ...base, office: 'not an id' }).success).toBe(false)
  })

  it('shows every field when the public API names none', () => {
    const all = publishedDataSchema({ ...team, publicApi: {} })
    const json = z.toJSONSchema(all, { io: 'output', unrepresentable: 'any' }) as { properties: Record<string, unknown> }
    expect(Object.keys(json.properties)).toContain('notes')
  })
})

import { describe, expect, it } from 'vitest'
import { collectionTypes } from '../src/types.ts'

const ENTRY = '/api/v1/content/collections/{slug}/{idOrSlug}'

/** An entry as the instance's document answers it to a read token (apps/api `withCollections`), with `data` given. */
const entryOf = (slug: string, data: unknown) => ({
  type: 'object',
  properties: { id: { type: 'string' }, collection: { type: 'string', const: slug }, data, media: { type: 'object' }, links: { type: 'object' }, publishedAt: { type: 'string' }, updatedAt: { type: 'string' } },
  required: ['id', 'collection', 'data', 'media', 'links', 'publishedAt', 'updatedAt'],
  additionalProperties: false
})
const documentOf = (schema: unknown) => ({ paths: { [ENTRY]: { get: { responses: { '2XX': { content: { 'application/json': { schema } } } } } } } })

const ID = { type: 'string', format: 'uuid' }
// Shaped like Zod's JSON Schema of a collection's published data (`publishedDataSchema`).
const team = {
  type: 'object',
  properties: {
    name: { type: 'string', maxLength: 200 },
    email: { anyOf: [{ type: 'string', format: 'email' }, { type: 'null' }] },
    lead: { type: 'boolean' },
    rank: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
    level: { type: 'string', enum: ['junior', 'senior'] },
    office: { anyOf: [{ anyOf: [ID, { type: 'object', properties: { id: ID, collection: { type: 'string' }, data: { type: 'object', propertyNames: { type: 'string' }, additionalProperties: {} } }, required: ['id', 'collection', 'data'], additionalProperties: false }] }, { type: 'null' }] },
    skills: { type: 'array', items: { type: 'string' } },
    links: { type: 'array', items: { type: 'object', properties: { 'label': { type: 'string' }, 'new-tab': { type: 'boolean' }, 'id': ID }, required: ['label', 'new-tab'], additionalProperties: false } },
    card: { anyOf: [{}, { type: 'null' }] },
    body: { anyOf: [{ type: 'object', properties: { type: { type: 'string', const: 'doc' } }, required: ['type'], additionalProperties: {} }, { type: 'null' }] }
  },
  required: ['name', 'email', 'lead', 'rank', 'level', 'office', 'skills', 'links', 'card', 'body'],
  additionalProperties: false
}
const notes = { type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false }

/*
 * `shade-types` (KA17): the published data of each collection the instance's OpenAPI document describes to a read
 * token, as TypeScript, for `createShadeClient<ShadeCollections>(…)`.
 */
describe('collectionTypes', () => {
  it('writes each collection\'s published data by its slug', () => {
    const { slugs, source } = collectionTypes(documentOf({ oneOf: [entryOf('team', team), entryOf('notes', notes)] }))
    expect(slugs).toEqual(['team', 'notes'])
    expect(source).toContain('export interface ShadeCollections {')
    expect(source).toContain(`  'team': {
    name: string
    email: string | null
    lead: boolean
    rank: number | null
    level: 'junior' | 'senior'
    office: string | {
      id: string
      collection: string
      data: Record<string, unknown>
    } | null
    skills: string[]
    links: {
      label: string
      'new-tab': boolean
      id?: string
    }[]
    card: unknown
    body: {
      type: 'doc'
      [key: string]: unknown
    } | null
  }`)
    expect(source).toContain(`  'notes': {
    title: string
  }`)
  })

  it('takes a document with one collection, whose answer is not a union', () => {
    expect(collectionTypes(documentOf(entryOf('notes', notes))).source).toContain(`'notes': {`)
  })

  it('refuses a document that describes no collection: one fetched without a read token', () => {
    expect(() => collectionTypes({ paths: { [ENTRY]: { get: { responses: { '2XX': { description: 'Done' } } } } } })).toThrow(/read token/)
  })

  it('refuses a schema it cannot write rather than guess', () => {
    expect(() => collectionTypes(documentOf(entryOf('notes', { $ref: '#/components/schemas/Notes' })))).toThrow(/\$ref/)
  })
})

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { openApiJson } from '../../src/console/openapi.ts'
import { apiContractOf, CONTRACT_FILE, contractChanges, contractMessage, type ApiContract } from '../../src/http/api-contract.ts'

/*
 * The versioned API's promise (decision 0004 points 15 and 16): a breaking change to /api/v1 comes as /api/v2. The
 * committed snapshot, `api-contract.json`, is compared with the document today's routes build; the rules are tried on
 * small documents of their own first.
 */

type Json = Record<string, unknown>

const operation = (extra: Json = {}): Json => ({
  summary: 'Entries',
  description: 'Words that are no contract',
  tags: ['Content'],
  security: [{ readToken: [] }],
  parameters: [
    { name: 'slug', in: 'path', required: true, schema: { type: 'string' } },
    { name: 'locale', in: 'query', required: false, schema: { type: 'string', maxLength: 10 } }
  ],
  responses: { '2XX': { description: 'Done', content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'string' }, status: { type: 'string', enum: ['draft', 'published'] } }, required: ['id', 'status'] } } } } },
  ...extra
})
const body = (schema: Json) => ({ requestBody: { required: true, content: { 'application/json': { schema } } } })
const submitBody = { type: 'object', properties: { name: { type: 'string', maxLength: 100 }, kind: { type: 'string', enum: ['a', 'b'] }, description: { type: 'string' } }, required: ['name'] }

const documentOf = (paths: Record<string, Record<string, Json>>): Json => ({
  openapi: '3.1.0',
  info: { title: 'SHADE API', version: '1' },
  paths,
  components: { securitySchemes: { readToken: { type: 'http', scheme: 'bearer', description: 'A token' } } }
})
const base = () => documentOf({
  '/api/v1/content/collections/{slug}': { get: operation() },
  '/api/v1/account/links/{id}/peek': { post: { ...operation({ security: [], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }] }), ...body(submitBody) } }
})
const LIST = '/api/v1/content/collections/{slug}'
const SUBMIT = '/api/v1/account/links/{id}/peek'

/** The base document with one change made to a copy. */
function changed(change: (document: { paths: Record<string, Record<string, Json>>, components: { securitySchemes: Record<string, Json> } }) => void): ApiContract {
  const document = structuredClone(base()) as Parameters<typeof change>[0]
  change(document)
  return apiContractOf(document as unknown as Json)
}
const submitSchema = (document: { paths: Record<string, Record<string, Json>> }) =>
  ((document.paths[SUBMIT]!.post!.requestBody as Json).content as Record<string, { schema: Json & { properties: Record<string, Json>, required: string[] } }>)['application/json']!.schema
const answerSchema = (document: { paths: Record<string, Record<string, Json>> }) =>
  ((document.paths[LIST]!.get!.responses as Record<string, Json>)['2XX']!.content as Record<string, { schema: Json & { properties: Record<string, Json>, required: string[] } }>)['application/json']!.schema

describe('the API contract (decision 0004 points 15 and 16)', () => {
  it('keeps what a client relies on and leaves out words: summaries, descriptions and tags', () => {
    const contract = apiContractOf(base())
    expect(Object.keys(contract.operations)).toEqual([`POST ${SUBMIT}`, `GET ${LIST}`])
    expect(contract.operations[`GET ${LIST}`]).toEqual({
      auth: 'readToken',
      parameters: { 'path slug': { required: true, schema: { type: 'string' } }, 'query locale': { required: false, schema: { maxLength: 10, type: 'string' } } },
      answer: { properties: { id: { type: 'string' }, status: { enum: ['draft', 'published'], type: 'string' } }, required: ['id', 'status'], type: 'object' }
    })
    // A field named `description` is a field, not words.
    expect(Object.keys((contract.operations[`POST ${SUBMIT}`]!.body!.schema as { properties: Json }).properties)).toEqual(['description', 'kind', 'name'])
    expect(contract.schemes).toEqual({ readToken: { scheme: 'bearer', type: 'http' } })
    expect(contractChanges(contract, apiContractOf(base()))).toEqual({ breaking: [], additive: [] })
    // Words changed: nothing to record.
    expect(contractChanges(contract, changed((document) => {
      document.paths[LIST]!.get!.summary = 'Other words'
    }))).toEqual({ breaking: [], additive: [] })
  })

  it('catches every kind of breaking change', () => {
    const before = apiContractOf(base())
    const breaking = (change: Parameters<typeof changed>[0]) => contractChanges(before, changed(change)).breaking
    // A route removed; a method removed.
    expect(breaking((document) => {
      document.paths = { [SUBMIT]: document.paths[SUBMIT]! }
    })).toEqual([`GET ${LIST}: removed`])
    expect(breaking((document) => {
      document.paths[SUBMIT] = { put: document.paths[SUBMIT]!.post! }
    })).toEqual([`POST ${SUBMIT}: removed`])
    // A required request field added: in the body, or as a parameter; an optional one made required.
    expect(breaking((document) => {
      submitSchema(document).properties.email = { type: 'string' }
      submitSchema(document).required.push('email')
    })).toEqual([`POST ${SUBMIT}: request body.email: a required request field added`])
    expect(breaking((document) => {
      (document.paths[LIST]!.get!.parameters as Json[]).push({ name: 'page', in: 'query', required: true, schema: { type: 'integer' } })
    })).toEqual([`GET ${LIST}: query page: a required parameter added`])
    expect(breaking((document) => {
      submitSchema(document).required.push('kind')
    })).toEqual([`POST ${SUBMIT}: request body.kind: now required`])
    // A request field's type narrowed: another type, a tighter limit, fewer accepted values.
    expect(breaking((document) => {
      submitSchema(document).properties.name = { type: 'integer' }
    })).toEqual([`POST ${SUBMIT}: request body.name: no longer accepts string`])
    expect(breaking((document) => {
      submitSchema(document).properties.name = { type: 'string', maxLength: 50 }
    })).toEqual([`POST ${SUBMIT}: request body.name: maxLength tightened from 100 to 50`])
    expect(breaking((document) => {
      (document.paths[LIST]!.get!.parameters as Json[])[1]!.schema = { type: 'string', maxLength: 10, pattern: '^[a-z]+$' }
    })).toEqual([`GET ${LIST}: query locale: pattern added: ^[a-z]+$`])
    // A response field removed, or its type changed.
    expect(breaking((document) => {
      delete answerSchema(document).properties.id
      answerSchema(document).required = ['status']
    })).toEqual([`GET ${LIST}: answer.id: a response field removed`])
    expect(breaking((document) => {
      answerSchema(document).properties.id = { type: 'integer' }
    })).toEqual([`GET ${LIST}: answer.id: may no longer be string`, `GET ${LIST}: answer.id: may now be integer`])
    expect(breaking((document) => {
      answerSchema(document).properties.id = { anyOf: [{ type: 'string' }, { type: 'null' }] }
    })).toEqual([`GET ${LIST}: answer.id: may now be null`])
    expect(breaking((document) => {
      answerSchema(document).required = ['status']
    })).toEqual([`GET ${LIST}: answer.id: may now be missing`])
    // An enum value removed, in a request or an answer.
    expect(breaking((document) => {
      submitSchema(document).properties.kind = { type: 'string', enum: ['a'] }
    })).toEqual([`POST ${SUBMIT}: request body.kind: value "b" removed`])
    expect(breaking((document) => {
      answerSchema(document).properties.status = { type: 'string', enum: ['published'] }
    })).toEqual([`GET ${LIST}: answer.status: value "draft" removed`])
    // Auth tightened: a token where none was needed, or another kind of token; a scheme changed.
    expect(breaking((document) => {
      document.paths[SUBMIT]!.post!.security = [{ readToken: [] }]
    })).toEqual([`POST ${SUBMIT}: auth tightened: needs readToken, was none`])
    expect(breaking((document) => {
      document.components.securitySchemes.readToken = { type: 'apiKey', in: 'cookie', name: 'shade' }
    })).toEqual(['auth scheme readToken: changed'])
  })

  it('records additive changes, and fails until the snapshot is updated', () => {
    const before = apiContractOf(base())
    const after = changed((document) => {
      document.paths['/api/v1/content/site'] = { get: operation({ parameters: [] }) }
      submitSchema(document).properties.phone = { type: 'string' }
      submitSchema(document).properties.kind = { type: 'string', enum: ['a', 'b', 'c'] }
      submitSchema(document).properties.name = { type: 'string', maxLength: 200 }
      answerSchema(document).properties.title = { type: 'string' }
      document.paths[LIST]!.get!.security = []
    })
    const changes = contractChanges(before, after)
    expect(changes.breaking).toEqual([])
    expect(changes.additive).toEqual([
      `GET ${LIST}: answer.title: a response field added`,
      `GET ${LIST}: auth loosened: needs none, was readToken`,
      'GET /api/v1/content/site: added',
      `POST ${SUBMIT}: request body.kind: value "c" added`,
      `POST ${SUBMIT}: request body.name: maxLength loosened from 100 to 200`,
      `POST ${SUBMIT}: request body.phone: an optional request field added`
    ])
    // Additive changes still fail until `pnpm api:contract` writes them, so review sees them.
    expect(contractMessage(changes)).toMatch(/pnpm api:contract/)
    expect(contractMessage(changes)).not.toMatch(/\/api\/v2/)
    expect(contractMessage({ breaking: [], additive: [] })).toBeNull()
  })

  it('says how to go on with a breaking change: /api/v2, or before 0.1.0 a deliberate update with a note', () => {
    const message = contractMessage({ breaking: [`GET ${LIST}: removed`], additive: [] })!
    expect(message).toContain(`GET ${LIST}: removed`)
    expect(message).toContain('/api/v2')
    expect(message).toContain('pnpm api:contract --breaking "<release note>"')
    // Against a release, no snapshot update can make it right.
    const released = contractMessage({ breaking: [`GET ${LIST}: removed`], additive: [] }, '0.1.0')!
    expect(released).toContain('since SHADE 0.1.0')
    expect(released).not.toContain('--breaking')
  })

  it('records a change it has no rule for, never passing it unseen', () => {
    const before = apiContractOf(base())
    const after = changed((document) => {
      submitSchema(document).properties.name = { type: 'string', maxLength: 100, contentEncoding: 'base64' }
    })
    expect(contractChanges(before, after)).toEqual({ breaking: [], additive: [`POST ${SUBMIT}: request body.name: changed`] })
  })
})

describe('the committed snapshot', () => {
  it('matches the document today\'s routes build', () => {
    const snapshot = JSON.parse(readFileSync(CONTRACT_FILE, 'utf8')) as ApiContract
    const today = apiContractOf(JSON.parse(openApiJson()) as Json, snapshot.notes)
    const changes = contractChanges(snapshot, today)
    expect(contractMessage(changes) ?? '').toBe('')
    // Equal to the byte, so it is what `pnpm api:contract` writes.
    expect(readFileSync(CONTRACT_FILE, 'utf8')).toBe(`${JSON.stringify(today, null, 2)}\n`)
  })
})

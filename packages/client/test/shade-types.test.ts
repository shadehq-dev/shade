import { describe, expect, it } from 'vitest'
import { run } from '../src/shade-types.ts'

const ENTRY = '/api/v1/content/collections/{slug}/{idOrSlug}'
const notes = { type: 'object', properties: { collection: { const: 'notes' }, data: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false } } }
const described = { paths: { [ENTRY]: { get: { responses: { '2XX': { content: { 'application/json': { schema: notes } } } } } } } }

/** The command with a fake instance: what it asked for, what it wrote and printed. */
function harness(answer: () => Response = () => Response.json(described)) {
  const asked: { url: string, authorization: string | null }[] = []
  const written: Record<string, string> = {}
  const out: string[] = []
  const errors: string[] = []
  const deps = {
    fetch: async (url: string | URL | Request, init?: RequestInit) => {
      asked.push({ url: String(url), authorization: new Headers(init?.headers).get('authorization') })
      return answer()
    },
    writeFile: async (file: string, text: string) => {
      written[file] = text
    },
    out: (text: string) => out.push(text),
    error: (text: string) => errors.push(text)
  }
  return { asked, written, out, errors, deps }
}

/*
 * `shade-types` (KA17): reads an instance's OpenAPI document with a read token and writes the frontend's collection
 * types (`collectionTypes`).
 */
describe('shade-types', () => {
  it('reads the document with the token and writes the types to --out', async () => {
    const { asked, written, out, deps } = harness()
    expect(await run(['--url', 'https://admin.example.test/', '--token', 'shade_read', '--out', 'src/shade-types.ts'], {}, deps)).toBe(0)
    expect(asked).toEqual([{ url: 'https://admin.example.test/api/v1/openapi.json', authorization: 'Bearer shade_read' }])
    expect(written['src/shade-types.ts']).toContain(`'notes': {`)
    expect(out.join('\n')).toContain('1 collection')
  })

  it('takes the address and token from SHADE_API_URL and SHADE_TOKEN, and prints without --out', async () => {
    const { asked, written, out, deps } = harness()
    expect(await run([], { SHADE_API_URL: 'https://admin.example.test', SHADE_TOKEN: 'shade_env' }, deps)).toBe(0)
    expect(asked[0]!.authorization).toBe('Bearer shade_env')
    expect(written).toEqual({})
    expect(out.join('\n')).toContain('export interface ShadeCollections {')
  })

  it('stops without an address or a token, before asking anything', async () => {
    const { asked, errors, deps } = harness()
    expect(await run(['--url', 'https://admin.example.test'], {}, deps)).toBe(1)
    expect(errors.join('\n')).toMatch(/token/)
    expect(await run(['--token', 'shade_read'], {}, deps)).toBe(1)
    expect(errors.join('\n')).toMatch(/address/)
    expect(asked).toEqual([])
  })

  it('says why when the instance refuses the token', async () => {
    const { errors, written, deps } = harness(() => Response.json({ error: { code: 'UNAUTHORIZED', message: 'A valid API token is required' } }, { status: 401 }))
    expect(await run(['--url', 'https://admin.example.test', '--token', 'wrong', '--out', 'types.ts'], {}, deps)).toBe(1)
    expect(errors.join('\n')).toContain('401')
    expect(errors.join('\n')).toContain('A valid API token is required')
    expect(written).toEqual({})
  })
})

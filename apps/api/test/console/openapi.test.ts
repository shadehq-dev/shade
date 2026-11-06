import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { main, openApiJson } from '../../src/console/openapi'

const scratch = mkdtempSync(join(tmpdir(), 'shade-openapi-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe('openapi:export (the OpenAPI document the docs site publishes)', () => {
  it('describes core\'s versioned routes, without plugins, addresses or secrets', () => {
    const json = openApiJson()
    const document = JSON.parse(json) as { openapi: string, info: { title: string }, paths: Record<string, unknown>, tags: { name: string }[] }
    expect(document.openapi).toBe('3.1.0')
    expect(document.info.title).toBe('SHADE API')
    expect(Object.keys(document.paths)).toEqual(expect.arrayContaining(['/api/v1/content/site', '/api/v1/user/forms/{id}/submit', '/api/v1/data/collections/{slug}']))
    expect(document.tags.map(tag => tag.name)).toEqual(['Content', 'Visitor', 'Data'])
    expect(json).not.toMatch(/127\.0\.0\.1|xxxxxxxx|postgres:\/\//)
    expect(json.endsWith('}\n')).toBe(true)
  })

  it('writes the file it is given', () => {
    const file = join(scratch, 'openapi.json')
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      main([file])
    } finally {
      info.mockRestore()
    }
    expect(readFileSync(file, 'utf8')).toBe(openApiJson())
  })
})

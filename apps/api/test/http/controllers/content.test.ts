import { describe, expect, it } from 'vitest'
import { DataQuery } from '../../../src/http/controllers/content.ts'

describe('GET /api/v1/content/data/:name query', () => {
  it('takes the address of the page the items are shown on: a path on the site only', () => {
    expect(DataQuery.parse({ page: '/en/about' })).toMatchObject({ page: '/en/about', parameters: {} })
    expect(DataQuery.parse({})).not.toHaveProperty('page')
    for (const page of ['https://example.org/', '//example.org/', '/\\example.org', 'about', '/'.padEnd(2001, 'x')]) {
      expect(DataQuery.safeParse({ page }).success, page).toBe(false)
    }
  })
})

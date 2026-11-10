import { describe, expect, it } from 'vitest'
import { ListQuery, Slug } from '../../kernel/common.ts'

describe('Slug', () => {
  it.each(['', 'about', 'services/web-design', 'a1/b2/c3'])('accepts %j', (value) => {
    expect(Slug.safeParse(value).success).toBe(true)
  })

  it.each(['/about', 'about/', 'About', 'a--b', 'a//b', '-a', 'a b', 'é'])('rejects %j', (value) => {
    expect(Slug.safeParse(value).success).toBe(false)
  })
})

describe('ListQuery', () => {
  it('applies defaults and coerces numbers', () => {
    expect(ListQuery.parse({ page: '2' })).toEqual({ page: 2, perPage: 20, order: 'desc' })
  })
})

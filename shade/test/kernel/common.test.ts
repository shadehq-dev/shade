import { describe, expect, it } from 'vitest'
import { ListQuery, Slug, slugify } from '../../kernel/common.ts'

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

describe('slugify', () => {
  it('drops accents, joins words with single dashes and trims them', () => {
    expect(slugify('Über café')).toBe('uber-cafe')
    expect(slugify('  --Tablet / wide!  ')).toBe('tablet-wide')
    expect(slugify('€ ?')).toBe('')
  })

  it('cuts at the given length, and what it makes passes Slug', () => {
    expect(slugify('abcdef ghij', 8)).toBe('abcdef-g')
    expect(Slug.safeParse(slugify('Contact us — now')).success).toBe(true)
  })
})

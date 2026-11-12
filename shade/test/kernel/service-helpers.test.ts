import { describe, expect, it } from 'vitest'
import type { ShadeError } from '../../kernel/errors.ts'
import { isUniqueViolation, KEY_PAGE_MAX, keyPage, likePattern, normalizeUuid, pageOf, startsWithPattern, toIso, toIsoOrNull } from '../../kernel/service-helpers.ts'

/** The ShadeError `run` throws. */
function refusal(run: () => unknown): ShadeError {
  try {
    run()
  } catch (error) {
    return error as ShadeError
  }
  throw new Error('It did not throw')
}

describe('service helpers', () => {
  it('turns a page into a limit and an offset', () => {
    expect(pageOf({ page: 1, perPage: 20 })).toEqual({ limit: 20, offset: 0 })
    expect(pageOf({ page: 3, perPage: 25 })).toEqual({ limit: 25, offset: 50 })
  })

  it('writes timestamps as ISO strings, null staying null', () => {
    const date = new Date('2026-11-12T10:00:00.000Z')
    expect(toIso(date)).toBe('2026-11-12T10:00:00.000Z')
    expect(toIsoOrNull(date)).toBe('2026-11-12T10:00:00.000Z')
    expect(toIsoOrNull(null)).toBeNull()
  })

  it('accepts a uuid in either case as its lower-case form, and nothing else', () => {
    expect(normalizeUuid('0F8FAD5B-D9CB-469F-A165-70867728950E')).toBe('0f8fad5b-d9cb-469f-a165-70867728950e')
    for (const id of ['', 'abc', '0f8fad5b-d9cb-469f-a165-70867728950', '0f8fad5b-d9cb-469f-a165-70867728950e ', ' 0f8fad5b-d9cb-469f-a165-70867728950e', 'g0000000-0000-0000-0000-000000000000', '0f8fad5b-d9cb-469f-a165-70867728950e--']) {
      expect(normalizeUuid(id), id).toBeNull()
    }
  })

  it('matches %, _ and backslash in search text as themselves', () => {
    expect(likePattern(String.raw`50%_off\now`)).toBe(String.raw`%50\%\_off\\now%`)
    expect(startsWithPattern('a_b%')).toBe(String.raw`a\_b\%%`)
  })

  it('checks a page of keys, never quietly changing it', () => {
    expect(keyPage({}, 10)).toEqual({ prefix: '', limit: 100, cursor: null })
    expect(keyPage({ prefix: 'abc', limit: 1, cursor: 'k' }, 10)).toEqual({ prefix: 'abc', limit: 1, cursor: 'k' })
    expect(keyPage({ limit: KEY_PAGE_MAX, cursor: null }, 10)).toEqual({ prefix: '', limit: KEY_PAGE_MAX, cursor: null })
    // An empty cursor is the first page.
    expect(keyPage({ cursor: '' }, 10).cursor).toBeNull()
    for (const options of [{ prefix: 'x'.repeat(11) }, { prefix: 5 }, { limit: 0 }, { limit: KEY_PAGE_MAX + 1 }, { limit: 1.5 }, { limit: '10' }, { cursor: 7 }]) {
      expect(refusal(() => keyPage(options, 10)).code, JSON.stringify(options)).toBe('VALIDATION')
    }
  })

  it('finds a unique violation down the cause chain, on any constraint or the one asked for', () => {
    const driver = { code: '23505', constraint_name: 'users_email_unique' }
    const wrapped = new Error('Failed query', { cause: new Error('inner', { cause: driver }) })
    expect(isUniqueViolation(wrapped)).toBe(true)
    expect(isUniqueViolation(wrapped, 'users_email_unique')).toBe(true)
    expect(isUniqueViolation(wrapped, 'other_unique')).toBe(false)
    expect(isUniqueViolation(new Error('x', { cause: { code: '23503' } }))).toBe(false)
    expect(isUniqueViolation(null)).toBe(false)
    expect(isUniqueViolation('23505')).toBe(false)
  })
})

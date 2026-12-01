import { describe, expect, it } from 'vitest'
import { isServerGone } from '../../../app/utils/api-error.ts'

const answered = (status: number, error?: { code: string, message: string, key?: string }) => ({ status, statusCode: status, response: {}, data: error ? { error } : undefined })

describe('isServerGone', () => {
  it('is true when no answer came at all (the connection broke)', () => {
    expect(isServerGone(new TypeError('Failed to fetch'))).toBe(true)
  })

  it('is false for a 502 or 504 the API answered itself, a plugin that did not answer', () => {
    expect(isServerGone(answered(502, { code: 'BAD_GATEWAY', message: 'The plugin did not answer' }))).toBe(false)
    expect(isServerGone(answered(504, { code: 'BAD_GATEWAY', message: 'The plugin took longer than 10 seconds' }))).toBe(false)
  })

  it('is true for a proxy\'s 502 and 504 and a 503 without an API message', () => {
    expect(isServerGone(answered(502))).toBe(true)
    expect(isServerGone(answered(504))).toBe(true)
    expect(isServerGone(answered(503))).toBe(true)
  })

  it('is true for SHADE\'s own 503 while it starts', () => {
    expect(isServerGone(answered(503, { code: 'UNAVAILABLE', message: 'SHADE is starting up. Try again in a moment.', key: 'api.errors.starting' }))).toBe(true)
  })

  it('is false for the API\'s own refusals, a 503 in maintenance included', () => {
    expect(isServerGone(answered(503, { code: 'UNAVAILABLE', message: 'In maintenance', key: 'common.errors.maintenance' }))).toBe(false)
    expect(isServerGone(answered(413, { code: 'VALIDATION', message: 'Too large' }))).toBe(false)
    expect(isServerGone(answered(500))).toBe(false)
  })
})

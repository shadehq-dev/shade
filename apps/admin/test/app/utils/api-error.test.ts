import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiErrorMessage, isServerGone, issueReason, unshownIssueReasons } from '../../../app/utils/api-error.ts'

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

describe('reasons of VALIDATION issues', () => {
  const texts: Record<string, string> = { 'common.validation.email': 'Enter a valid email address', 'common.validation.required': 'Required' }
  const stub = () => {
    vi.stubGlobal('moduleText', () => undefined)
    vi.stubGlobal('useNuxtApp', () => ({ $i18n: { t: (key: string) => texts[key] ?? key, te: (key: string) => key in texts, locale: { value: 'en' } } }))
  }
  afterEach(() => vi.unstubAllGlobals())

  it('says Zod’s own reason readably, and leaves a keyed or unknown one as it is', () => {
    stub()
    expect(issueReason({ message: 'Invalid email address' })).toBe('Enter a valid email address')
    expect(issueReason({ message: 'Too small: expected string to have >=1 characters' })).toBe('Required')
    expect(issueReason({ message: 'Nope, not like that' })).toBe('Nope, not like that')
  })

  it('lists the issues no field shows, each under its label, and the ones without a path', () => {
    stub()
    const error = { data: { error: { code: 'VALIDATION', message: 'Invalid input', issues: [{ path: 'fromAddress', message: 'Invalid email address' }, { path: 'smtp.host', message: 'Required' }, { path: '', message: 'Nope' }] } } }
    expect(unshownIssueReasons(error, { getErrors: () => [{ name: 'smtp.host' }] }, { fromAddress: 'Sender address' })).toEqual(['Sender address: Enter a valid email address', 'Nope'])
  })

  it('says the reasons instead of a bare "Invalid input", with no raw field path', () => {
    stub()
    const invalid = { data: { error: { code: 'VALIDATION', message: 'Invalid input', key: 'common.errors.invalidInput', issues: [{ path: 'fromAddress', message: 'Invalid email address' }] } } }
    expect(apiErrorMessage(invalid)).toBe('Enter a valid email address')
  })
})

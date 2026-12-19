import { describe, expect, it } from 'vitest'
import { isSessionCall, sessionEndedBy } from '../../../app/utils/session-ended.ts'

const refused = (statusCode: number, key: string) => ({ statusCode, data: { error: { code: 'X', message: 'm', key } } })

describe('noticing an ended session (review P3)', () => {
  it('takes a 401 that says nobody is signed in, and no other answer', () => {
    expect(sessionEndedBy(refused(401, 'common.errors.unauthorized'))).toBe(true)
    expect(sessionEndedBy(refused(401, 'common.errors.signInFirst'))).toBe(true)
    // A wrong password or code is a 401 too, but the session is fine.
    expect(sessionEndedBy(refused(401, 'accounts.errors.passwordWrong'))).toBe(false)
    expect(sessionEndedBy(refused(403, 'common.errors.forbidden'))).toBe(false)
    expect(sessionEndedBy(new Error('offline'))).toBe(false)
    expect(sessionEndedBy(null)).toBe(false)
  })

  it('looks only at calls to the API that are not part of signing in', () => {
    expect(isSessionCall('/api/collections/posts?page=2')).toBe(true)
    expect(isSessionCall('/api/auth/login')).toBe(false)
    expect(isSessionCall('/api/auth/two-factor')).toBe(false)
    expect(isSessionCall('/api/auth/me')).toBe(false)
    expect(isSessionCall('/brand/shade-logo-ink.svg')).toBe(false)
    expect(isSessionCall('/apiary')).toBe(false)
  })
})

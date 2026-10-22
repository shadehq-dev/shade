import { describe, expect, it } from 'vitest'
import { userSessionUrl } from './user'

describe('userSessionUrl', () => {
  it('asks the public role when the roles are split, the one server otherwise', () => {
    expect(userSessionUrl({ SHADE_API_URL: 'http://admin:3000/', SHADE_USER_URL: 'https://example.org/' }))
      .toBe('https://example.org/api/v1/user/auth/get-session')
    expect(userSessionUrl({ SHADE_API_URL: 'http://shade:3000/', SHADE_USER_URL: '' }))
      .toBe('http://shade:3000/api/v1/user/auth/get-session')
  })
})

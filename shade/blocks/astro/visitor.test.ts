import { describe, expect, it } from 'vitest'
import { visitorSessionUrl } from './visitor'

describe('visitorSessionUrl', () => {
  it('asks the public role when the roles are split, the one server otherwise', () => {
    expect(visitorSessionUrl({ SHADE_API_URL: 'http://admin:3000/', SHADE_VISITOR_URL: 'https://example.org/' }))
      .toBe('https://example.org/api/v1/visitor/auth/get-session')
    expect(visitorSessionUrl({ SHADE_API_URL: 'http://shade:3000/', SHADE_VISITOR_URL: '' }))
      .toBe('http://shade:3000/api/v1/visitor/auth/get-session')
  })
})

import { describe, expect, it } from 'vitest'
import { legacyEnvWarnings } from './config'

describe('legacyEnvWarnings', () => {
  it('names each variable still called LEGACY_ and what SHADE reads instead', () => {
    expect(legacyEnvWarnings({ LEGACY_API_ROLE: 'all', SHADE_API_URL: 'x', PATH: '/bin' })).toEqual([
      'LEGACY_API_ROLE is ignored: SHADE reads SHADE_API_ROLE (compare your .env with .env.example)'
    ])
  })

  it('says nothing for a current environment', () => {
    expect(legacyEnvWarnings({ SHADE_API_ROLE: 'all' })).toEqual([])
  })
})

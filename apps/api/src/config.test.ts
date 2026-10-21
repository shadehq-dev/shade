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

// Scaffold (plugin platform, Phase 3): added cases as `it.todo`, filled in when each is built. The tests above keep
// their assertions.
describe('the plugin platform\'s settings (decisions 0003, 0007)', () => {
  it.todo('refuses to start without REDIS_URL')
  it.todo('reads SHADE_PLUGIN_APPROVAL as off by default')
})

import { describe, expect, it } from 'vitest'
import { playwrightArgs } from '../../scripts/e2e-shard.mjs'

describe('splitting the browser tests over CI\'s jobs (scripts/e2e-shard.mjs)', () => {
  it('leaves a local run as it is', () => {
    expect(playwrightArgs(['test', 'tests/media.spec.ts'], {})).toEqual(['test', 'tests/media.spec.ts'])
    expect(playwrightArgs(['test'], { E2E_SHARD: '' })).toEqual(['test'])
  })

  it('drops the -- pnpm forwards, so named specs still filter', () => {
    expect(playwrightArgs(['test', '--', 'sidebar', 'zz-a11y'], {})).toEqual(['test', 'sidebar', 'zz-a11y'])
  })

  it('runs one shard of E2E_SHARD, or the one --shard names', () => {
    expect(playwrightArgs(['test'], { E2E_SHARD: '2/3' })).toEqual(['test', '--shard=2/3'])
    expect(playwrightArgs(['test', '--shard=1/2'], { E2E_SHARD: '2/3' })).toEqual(['test', '--shard=1/2'])
    expect(playwrightArgs(['test', '--shard', '1/2'], { E2E_SHARD: '2/3' })).toEqual(['test', '--shard', '1/2'])
  })

  it('refuses a shard that is not one of a whole number of shards', () => {
    for (const value of ['0/2', '3/2', '1', 'a/b', '1/0']) {
      expect(() => playwrightArgs(['test'], { E2E_SHARD: value }), value).toThrow(`E2E_SHARD must be <shard>/<shards>, such as 1/2, not "${value}"`)
    }
  })
})

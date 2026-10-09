import { describe, expect, it } from 'vitest'
import { createVault } from './vault'

const SECRET = 'a-test-secret-that-is-long-enough-to-use'

describe('vault', () => {
  it('seals and opens, differently every time', () => {
    const vault = createVault(SECRET)
    const first = vault.seal('live_abc')
    expect(first).not.toContain('live_abc')
    expect(vault.seal('live_abc')).not.toBe(first)
    expect(vault.open(first)).toBe('live_abc')
  })

  it('refuses values sealed with another key or changed afterwards', () => {
    const sealed = createVault(SECRET).seal('live_abc')
    expect(() => createVault(`${SECRET}!`).open(sealed)).toThrow()
    expect(() => createVault(SECRET, 'other-purpose').open(sealed)).toThrow()
    const [version, iv, tag, data] = sealed.split('.')
    expect(() => createVault(SECRET).open([version, iv, tag, `${data}A`].join('.'))).toThrow()
    expect(() => createVault('short')).toThrow()
  })
})

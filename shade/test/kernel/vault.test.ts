import { describe, expect, it } from 'vitest'
import { createVault, openSealed } from '../../kernel/vault.ts'

const SECRET = 'a-test-secret-that-is-long-enough-to-use'

describe('vault', () => {
  it('seals and opens, differently every time', () => {
    const vault = createVault(SECRET)
    const first = vault.seal('live_abc')
    expect(first).not.toContain('live_abc')
    expect(vault.seal('live_abc')).not.toBe(first)
    expect(vault.open(first)).toBe('live_abc')
  })

  it('hashes the same value the same way, per key', () => {
    const vault = createVault(SECRET)
    expect(vault.hash('192.0.2.1')).toBe(vault.hash('192.0.2.1'))
    expect(vault.hash('192.0.2.1')).not.toBe(vault.hash('192.0.2.2'))
    expect(createVault(`${SECRET}!`).hash('192.0.2.1')).not.toBe(vault.hash('192.0.2.1'))
    expect(vault.hash('192.0.2.1')).toMatch(/^[0-9a-f]{64}$/)
  })

  it('refuses values sealed with another key or changed afterwards', () => {
    const sealed = createVault(SECRET).seal('live_abc')
    expect(() => createVault(`${SECRET}!`).open(sealed)).toThrow()
    expect(() => createVault(SECRET, 'other-purpose').open(sealed)).toThrow()
    const [version, iv, tag, data] = sealed.split('.')
    expect(() => createVault(SECRET).open([version, iv, tag, `${data}A`].join('.'))).toThrow()
    expect(() => createVault('short')).toThrow()
  })

  it('opens a stored secret, or gives null when it was sealed with another APP_SECRET (architecture review, bug 6)', () => {
    const sealed = createVault(SECRET).seal('live_abc')
    expect(openSealed(createVault(SECRET), sealed)).toBe('live_abc')
    expect(openSealed(createVault(`${SECRET}!`), sealed)).toBeNull()
    expect(openSealed(undefined, sealed)).toBeNull()
    expect(openSealed(createVault(SECRET), null)).toBeNull()
  })
})

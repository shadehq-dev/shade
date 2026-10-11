import { randomBytes, scryptSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { generateToken, getDummyHash, hashPassword, hashToken, verifyPassword } from './crypto'

describe('hashPassword / verifyPassword', () => {
  it('round-trips and rejects a wrong password', async () => {
    const hash = await hashPassword('correct horse battery staple')
    expect(hash).toMatch(/^scrypt\$N=131072,r=8,p=1\$[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=$/)
    expect(await verifyPassword('correct horse battery staple', hash)).toBe(true)
    expect(await verifyPassword('correct horse battery stapler', hash)).toBe(false)
  })

  it('uses a fresh salt per hash', async () => {
    expect(await hashPassword('same')).not.toBe(await hashPassword('same'))
  })

  it('reads the parameters from the stored hash', async () => {
    // A hash made with other parameters (as before a tuning change) still verifies.
    const salt = randomBytes(16)
    const key = scryptSync('pw', salt, 32, { N: 1024, r: 8, p: 1 })
    expect(await verifyPassword('pw', `scrypt$N=1024,r=8,p=1$${salt.toString('base64')}$${key.toString('base64')}`)).toBe(true)
    const hash = await hashPassword('pw')
    expect(await verifyPassword('pw', hash.replace('r=8', 'r=9'))).toBe(false)
  })

  it.each([
    '',
    'plaintext',
    '$argon2id$v=19$m=65536,t=3,p=2$c2FsdA$aGFzaA',
    'scrypt$N=1000,r=8,p=1$c2FsdHNhbHRzYWx0c2FsdA==$aGFzaA==', // N not a power of two
    'scrypt$N=1073741824,r=8,p=1$c2FsdHNhbHRzYWx0c2FsdA==$aGFzaA==', // memory bomb
    'scrypt$N=1024,r=0,p=1$c2FsdHNhbHRzYWx0c2FsdA==$aGFzaA==',
    'scrypt$N=1024,r=8,p=1$!!!$aGFzaA==',
    'scrypt$N=1024,r=8,p=1$c2FsdHNhbHRzYWx0c2FsdA==$'
  ])('returns false for malformed hash %j', async (hash) => {
    expect(await verifyPassword('pw', hash)).toBe(false)
  })

  it('has a stable dummy hash that matches nothing obvious', async () => {
    expect(await getDummyHash()).toBe(await getDummyHash())
    expect(await verifyPassword('', await getDummyHash())).toBe(false)
  })
})

describe('tokens', () => {
  it('generates prefixed, unique, url-safe tokens', () => {
    const token = generateToken('vsl')
    expect(token).toMatch(/^vsl_[A-Za-z0-9_-]{43}$/)
    expect(generateToken('vsl')).not.toBe(token)
  })

  it('hashes with SHA-256', () => {
    expect(hashToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})

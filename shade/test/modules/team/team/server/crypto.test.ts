import { randomBytes, scryptSync } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { generateToken, hashToken } from '../../../../../modules/team/team/server/crypto.ts'
import { hashPassword, setPasswordHashCostForTests, verifyPassword } from '../../../../../kernel/passwords.ts'

describe('hashPassword / verifyPassword', () => {
  // The production cost, which the test setup lowers for every other test (scripts/test-setup.ts).
  beforeAll(() => setPasswordHashCostForTests(2 ** 17))
  afterAll(() => setPasswordHashCostForTests(2 ** 12))

  it('round-trips and rejects a wrong password', async () => {
    const hash = await hashPassword('correct horse battery staple')
    expect(hash).toMatch(/^scrypt\$N=131072,r=8,p=1\$[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=$/)
    expect(await verifyPassword('correct horse battery staple', hash)).toBe(true)
    expect(await verifyPassword('correct horse battery stapler', hash)).toBe(false)
  })

  it('lets only the test setup lower the cost, and never below 2^12 or above production', async () => {
    for (const N of [2 ** 11, 2 ** 18, 3000, 0]) expect(() => setPasswordHashCostForTests(N)).toThrow('The test hash cost must be a power of two from 4096 to 131072')
    setPasswordHashCostForTests(2 ** 12)
    const cheap = await hashPassword('pw')
    expect(cheap.startsWith('scrypt$N=4096,r=8,p=1$')).toBe(true)
    setPasswordHashCostForTests(2 ** 17)
    // A cheap hash still verifies (it carries its own N), and new hashes are back at production cost.
    expect(await verifyPassword('pw', cheap)).toBe(true)
    expect((await hashPassword('pw')).startsWith('scrypt$N=131072,')).toBe(true)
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
    'scrypt$N=131072,r=1,p=1$c2FsdHNhbHRzYWx0c2FsdA==$aGFzaA==', // parameters scrypt refuses (N too large for r)
    'scrypt$N=1024,r=8,p=1$!!!$aGFzaA==',
    'scrypt$N=1024,r=8,p=1$c2FsdHNhbHRzYWx0c2FsdA==$'
  ])('returns false for malformed hash %j', async (hash) => {
    expect(await verifyPassword('pw', hash)).toBe(false)
  })
})

describe('tokens', () => {
  it('generates prefixed, unique, url-safe tokens', () => {
    const token = generateToken('shd')
    expect(token).toMatch(/^shd_[A-Za-z0-9_-]{43}$/)
    expect(generateToken('shd')).not.toBe(token)
  })

  it('hashes with SHA-256', () => {
    expect(hashToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})

import { createCipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { countOldSealed, createVault, openSealed, resealRows, secretKeyId } from '../../kernel/vault.ts'

const SECRET = 'a-test-secret-that-is-long-enough-to-use'

/** A value as the vault sealed it before KA7: `v1.<iv>.<tag>.<data>`, with no key id. */
function sealV1(secret: string, purpose: string, plain: string): string {
  const key = Buffer.from(hkdfSync('sha256', secret, 'shade', purpose, 32))
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.')
}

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
    const [version, id, iv, tag, data] = sealed.split('.')
    expect(() => createVault(SECRET).open([version, id, iv, tag, `${data}A`].join('.'))).toThrow()
    expect(() => createVault('short')).toThrow()
    expect(() => createVault(SECRET, 'shade:secrets', ['short'])).toThrow()
  })

  // KA7: rotating APP_SECRET. A sealed value names the key that sealed it, so the vault opens it with that key.
  it('seals as v2 with the id of the key, an id derived from the secret that reveals none of it', () => {
    const vault = createVault(SECRET)
    const [version, id] = vault.seal('live_abc').split('.')
    expect(version).toBe('v2')
    expect(id).toBe(secretKeyId(SECRET))
    expect(id).toMatch(/^[0-9a-f]{8}$/)
    expect(vault.keyId).toBe(id)
    expect(secretKeyId(`${SECRET}!`)).not.toBe(id)
    expect(SECRET).not.toContain(id!)
  })

  it('opens what a previous key sealed, v2 by its key id and v1 by trying the keys in order', () => {
    const OLD = `${SECRET}-old`
    const oldV2 = createVault(OLD).seal('live_abc')
    const oldV1 = sealV1(OLD, 'shade:secrets', 'live_v1')
    const rotated = createVault(SECRET, 'shade:secrets', [OLD])
    expect(rotated.open(oldV2)).toBe('live_abc')
    expect(rotated.open(oldV1)).toBe('live_v1')
    expect(createVault(OLD).open(oldV1)).toBe('live_v1')
    // Without the old key, neither opens.
    expect(() => createVault(SECRET).open(oldV2)).toThrow()
    expect(() => createVault(SECRET).open(oldV1)).toThrow()
    expect(openSealed(createVault(SECRET), oldV2)).toBeNull()
    // What it seals now, it seals with the current key.
    expect(rotated.seal('new').split('.')[1]).toBe(secretKeyId(SECRET))
    expect(() => createVault(OLD).open(rotated.seal('new'))).toThrow()
  })

  it('seals again with the current key only what an older key sealed, and says which are current without opening them', () => {
    const OLD = `${SECRET}-old`
    const rotated = createVault(SECRET, 'shade:secrets', [OLD])
    const old = createVault(OLD).seal('live_abc')
    const v1 = sealV1(SECRET, 'shade:secrets', 'live_v1')
    expect(rotated.isCurrent(old)).toBe(false)
    expect(rotated.isCurrent(v1)).toBe(false)
    const resealed = rotated.reseal(old)
    expect(rotated.isCurrent(resealed)).toBe(true)
    expect(createVault(SECRET).open(resealed)).toBe('live_abc')
    // Idempotent: a current value stays exactly as it is.
    expect(rotated.reseal(resealed)).toBe(resealed)
    expect(createVault(SECRET).open(rotated.reseal(v1))).toBe('live_v1')
    // A value no key opens is refused, not sealed again.
    expect(() => rotated.reseal(createVault(`${SECRET}-other`).seal('x'))).toThrow()
  })

  it('checks a keyed hash against the current and the previous keys, so links already sent keep working', () => {
    const OLD = `${SECRET}-old`
    const oldHash = createVault(OLD).hash('appointment-cancel|1')
    const rotated = createVault(SECRET, 'shade:secrets', [OLD])
    expect(rotated.hash('appointment-cancel|1')).not.toBe(oldHash)
    expect(rotated.hashMatches('appointment-cancel|1', oldHash)).toBe(true)
    expect(rotated.hashMatches('appointment-cancel|1', rotated.hash('appointment-cancel|1'))).toBe(true)
    expect(rotated.hashMatches('appointment-cancel|2', oldHash)).toBe(false)
    expect(rotated.hashMatches('appointment-cancel|1', 'short')).toBe(false)
    expect(createVault(SECRET).hashMatches('appointment-cancel|1', oldHash)).toBe(false)
  })

  it('opens a stored secret, or gives null when it was sealed with another APP_SECRET (architecture review, bug 6)', () => {
    const sealed = createVault(SECRET).seal('live_abc')
    expect(openSealed(createVault(SECRET), sealed)).toBe('live_abc')
    expect(openSealed(createVault(`${SECRET}!`), sealed)).toBeNull()
    expect(openSealed(undefined, sealed)).toBeNull()
    expect(openSealed(createVault(SECRET), null)).toBeNull()
  })

  it('seals stored rows again in batches, writes only what changes, and does nothing the second time', async () => {
    const OLD = `${SECRET}-old`
    const old = createVault(OLD)
    const rotated = createVault(SECRET, 'shade:secrets', [OLD])
    const table = new Map<string, Record<string, string>>([
      ['a', { key: old.seal('1'), other: rotated.seal('2') }],
      ['b', { key: rotated.seal('3') }],
      ['c', { key: createVault(`${SECRET}-lost`).seal('4'), more: old.seal('5') }],
      ['d', { key: old.seal('6') }]
    ])
    const pages: (string | null)[] = []
    const writes: string[] = []
    const page = async (after: string | null, limit: number) => {
      pages.push(after)
      return [...table.keys()].sort().filter(key => after === null || key > after).slice(0, limit).map(key => ({ key, sealed: table.get(key)! }))
    }
    // Row d was saved again meanwhile: its write finds other values and does nothing.
    const write = async (key: string, before: Readonly<Record<string, string>>, after: Record<string, string>) => {
      writes.push(key)
      if (key === 'd') return false
      table.set(key, after)
      return true
    }
    expect(countOldSealed(rotated, [...table].map(([key, sealed]) => ({ key, sealed })))).toBe(4)
    expect(await resealRows(rotated, 2, page, write)).toEqual({ resealed: 2, unreadable: 1, skipped: 1 })
    expect(pages).toEqual([null, 'b', 'd'])
    expect(writes).toEqual(['a', 'c', 'd'])
    expect(rotated.open(table.get('a')!.key!)).toBe('1')
    expect(rotated.isCurrent(table.get('c')!.more!)).toBe(true)
    writes.length = 0
    // Again: only d (still old, as the stand-in never wrote it) and c's unreadable value are left.
    expect(await resealRows(rotated, 2, page, write)).toEqual({ resealed: 0, unreadable: 1, skipped: 1 })
    expect(writes).toEqual(['d'])
  })
})

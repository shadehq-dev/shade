import { describe, expect, it } from 'vitest'
import { canonicalJson, generateModuleKeys, parseTrustedKeys, signatureOf, signModuleFile } from '../../../../../modules/packages/packages/server/signatures.ts'

describe('signed plugin files (decision 0011)', () => {
  const keys = generateModuleKeys()
  const trusted = [{ name: 'rg-digital', publicKey: keys.publicKey }]
  const file = { format: 1, name: 'weather', version: '1.0.0', description: 'The weather', code: 'export default {}' }

  it('writes the same JSON whatever the order of the keys', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { f: 1, e: 0 }], c: null } })).toBe('{"a":{"c":null,"d":[2,{"e":0,"f":1}]},"b":1}')
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}')
  })

  it('trusts a file signed with a trusted key, however its keys are ordered', () => {
    const signed = signModuleFile(file, keys.privateKeyPem, 'rg-digital')
    expect(signed.signature.key).toBe('rg-digital')
    expect(signatureOf(signed, trusted)).toEqual({ status: 'trusted', key: 'rg-digital' })
    const reordered = JSON.parse(JSON.stringify({ signature: signed.signature, code: signed.code, version: signed.version, name: signed.name, format: 1, description: signed.description }))
    expect(signatureOf(reordered, trusted)).toEqual({ status: 'trusted', key: 'rg-digital' })
  })

  it('refuses a file changed after signing, and counts unknown keys and no signature as unsigned', () => {
    const signed = signModuleFile(file, keys.privateKeyPem, 'rg-digital')
    expect(() => signatureOf({ ...signed, code: 'export default { evil: true }' }, trusted)).toThrowError(expect.objectContaining({ code: 'VALIDATION' }))
    expect(() => signatureOf({ ...signed, signature: { key: 'rg-digital', value: 'AAAA' } }, trusted)).toThrowError(expect.objectContaining({ code: 'VALIDATION' }))
    const other = generateModuleKeys()
    expect(signatureOf(signModuleFile(file, other.privateKeyPem, 'someone'), trusted)).toEqual({ status: 'unknown', key: 'someone' })
    // A key name that is trusted, but another key: the signature does not match.
    expect(() => signatureOf(signModuleFile(file, other.privateKeyPem, 'rg-digital'), trusted)).toThrowError(expect.objectContaining({ code: 'VALIDATION' }))
    expect(signatureOf(file, trusted)).toEqual({ status: 'unsigned', key: null })
  })

  it('reads the trusted keys from the configuration', () => {
    expect(parseTrustedKeys('')).toEqual([])
    expect(parseTrustedKeys(` rg-digital=${keys.publicKey} , other=${generateModuleKeys().publicKey}`).map(key => key.name)).toEqual(['rg-digital', 'other'])
    expect(() => parseTrustedKeys('rg-digital=not-a-key')).toThrow('not an Ed25519 public key')
    expect(() => parseTrustedKeys(keys.publicKey)).toThrow('is not name=key')
  })
})

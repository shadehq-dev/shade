import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { generateModuleKeys, signModuleFile } from '../../../modules/packages/packages/server/signatures.ts'
import { SandboxPackageFile } from '../../../modules/packages/packages/shared/untrusted.ts'
import { devModuleFolders, devModulesRefusal } from '../../../kernel/modules/dev.ts'
import { validateModule } from '../../../kernel/modules/loader.ts'
import { keyFingerprint, keyFingerprintFull, packageHash } from '../../../kernel/modules/signing.ts'
import { trustClaimProblems, trustOf, TRUST_CLAIM_KEYS, type TrustApproval, type TrustInput } from '../../../kernel/modules/trust.ts'

/*
 * Trusted and untrusted modules (decision 0011; module platform design §2, §8): `trustOf` works trust out from the
 * package and the instance's state only, and nothing a module writes claims it.
 */

const keys = generateModuleKeys()
const stranger = generateModuleKeys()
const trustedKeys = [{ name: 'rg-digital', publicKey: keys.publicKey }]
// A test release key pair, as `setReleaseKeysForTesting` gives tests (decision 0019 point 6.1, batch RS6a).
const releaseKeys = generateModuleKeys()
const releaseKeyList = [{ id: 'main', publicKey: releaseKeys.publicKey, slot: 'main' as const }]

/** A server package (format 3) as `shade-module build` writes it, before signing. */
const moduleMjs = Buffer.from('export default {}', 'utf8')
const serverPackage = {
  format: 3,
  name: 'readme-cards',
  version: '1.0.0',
  shade: '*',
  description: 'Cards',
  capabilities: {},
  uses: [],
  dashPlaces: {},
  files: [{ path: 'module.mjs', hash: createHash('sha256').update(moduleMjs).digest('hex'), size: moduleMjs.length }]
}
/** A sandbox package (format 1). */
const sandboxPackage = { format: 1, formatVersion: 2, name: 'greeter', version: '1.0.0', description: 'Greets', capabilities: {}, routes: [], code: 'export default {}' }

const input = (changes: Partial<TrustInput>): TrustInput => ({
  format: 3,
  file: serverPackage,
  trustedKeys,
  releaseKeys: [],
  approvals: [],
  approvalsOn: false,
  devFolder: null,
  ...changes
})

const approvalOf = (file: Record<string, unknown>, changes: Partial<TrustApproval> = {}): TrustApproval => ({
  id: 'a1',
  name: String(file.name),
  hash: packageHash(file),
  approvedBy: 'u1',
  approvedAt: '2026-10-21T10:00:00.000Z',
  revokedAt: null,
  ...changes
})

describe('trustOf (decision 0011)', () => {
  it('never reads trust from the manifest: trust, trusted and approval keys are refused', () => {
    // What a module writes is never read for trust: a package that claims it, unsigned, still doesn't run.
    for (const key of TRUST_CLAIM_KEYS) {
      const claiming = { ...serverPackage, [key]: key === 'approval' ? { id: 'a1', hash: 'x' } : 'trusted' }
      expect(trustOf(input({ file: claiming }))).toBeNull()
      expect(trustOf(input({ format: 1, file: { ...sandboxPackage, [key]: true } }))).toEqual({ level: 'untrusted', by: 'sandbox', signedBy: null })
    }
    // And the claims are refused outright: as top-level keys of a manifest or a package …
    expect(trustClaimProblems({ name: 'x', trust: 'trusted', trusted: true, approval: {} })).toEqual([
      '"trust" is not allowed: SHADE decides whether a module is trusted, never the module',
      '"trusted" is not allowed: SHADE decides whether a module is trusted, never the module',
      '"approval" is not allowed: SHADE decides whether a module is trusted, never the module'
    ])
    expect(trustClaimProblems({ name: 'x', description: 'trusted', capabilities: {} })).toEqual([])
    // … by the loader, whatever the module's kind …
    for (const key of TRUST_CLAIM_KEYS) {
      const manifest = { name: 'claims-trust', version: '1.0.0', description: 'x', [key]: true } as never
      expect(() => validateModule(manifest)).toThrow(`"${key}" is not allowed: SHADE decides whether a module is trusted, never the module`)
      expect(() => validateModule(manifest, 'untrusted')).toThrow(`"${key}" is not allowed`)
    }
    // … and `sandbox`, which only the code building a sandbox package's module sets, on a trusted module …
    const boxed = { name: 'claims-sandbox', version: '1.0.0', description: 'x', sandbox: { author: null, capabilities: [], hosts: [], installedAt: '2026-11-26T10:00:00.000Z' } }
    expect(() => validateModule(boxed)).toThrow('"sandbox" is not allowed: SHADE sets it for sandbox packages only, never the module')
    expect(() => validateModule(boxed, 'untrusted')).not.toThrow()
    // … and by the sandbox package's strict schema.
    expect(SandboxPackageFile.safeParse(sandboxPackage).success).toBe(true)
    for (const key of TRUST_CLAIM_KEYS) expect(SandboxPackageFile.safeParse({ ...sandboxPackage, [key]: true }).success).toBe(false)
  })

  it('keeps a sandbox package untrusted, even when a trusted key signed it', () => {
    const signed = signModuleFile(sandboxPackage, keys.privateKeyPem, 'rg-digital')
    expect(trustOf(input({ format: 1, file: signed }))).toEqual({ level: 'untrusted', by: 'sandbox', signedBy: 'rg-digital' })
    // Approved, in a development folder: still untrusted. The format sets the ceiling.
    expect(trustOf(input({ format: 1, file: signed, approvalsOn: true, approvals: [approvalOf(signed)], devFolder: '/modules/greeter' }))).toMatchObject({ level: 'untrusted' })
    // A key this instance doesn't trust, or a file changed after signing, is no signer.
    expect(trustOf(input({ format: 1, file: signModuleFile(sandboxPackage, stranger.privateKeyPem, 'rg-digital') }))).toEqual({ level: 'untrusted', by: 'sandbox', signedBy: null })
    expect(trustOf(input({ format: 1, file: { ...signed, description: 'Changed' } }))).toEqual({ level: 'untrusted', by: 'sandbox', signedBy: null })
  })

  it('does not run a server package that no trusted key signed and nobody approved', () => {
    const signed = signModuleFile(serverPackage, keys.privateKeyPem, 'rg-digital')
    expect(trustOf(input({ file: signed }))).toEqual({ level: 'trusted', by: 'signature', key: 'rg-digital' })
    // Unsigned; signed by a key the instance doesn't list; signed under a listed name with another key; changed after
    // signing; a signature that isn't one; a sandbox package passed off as a server package.
    expect(trustOf(input({ file: serverPackage }))).toBeNull()
    expect(trustOf(input({ file: signModuleFile(serverPackage, stranger.privateKeyPem, 'someone') }))).toBeNull()
    expect(trustOf(input({ file: signModuleFile(serverPackage, stranger.privateKeyPem, 'rg-digital') }))).toBeNull()
    expect(trustOf(input({ file: { ...signed, version: '1.0.1' } }))).toBeNull()
    expect(trustOf(input({ file: { ...serverPackage, signature: { key: 'rg-digital', value: 'AAAA' } } }))).toBeNull()
    expect(trustOf(input({ file: { ...serverPackage, signature: 'rg-digital' } }))).toBeNull()
    expect(trustOf(input({ file: signModuleFile({ ...serverPackage, format: 1 }, keys.privateKeyPem, 'rg-digital') }))).toBeNull()
    // The key is taken out of SHADE_TRUSTED_MODULE_KEYS: the package no longer runs.
    expect(trustOf(input({ file: signed, trustedKeys: [] }))).toBeNull()
  })

  it('trusts an approved package only for its hash: one changed byte is untrusted again', () => {
    const approval = approvalOf(serverPackage)
    expect(trustOf(input({ approvalsOn: true, approvals: [approval] }))).toEqual({
      level: 'trusted', by: 'approval', approvalId: 'a1', hash: packageHash(serverPackage), approvedBy: 'u1', approvedAt: '2026-10-21T10:00:00.000Z'
    })
    // The hash is SHA-256 of the whole package's canonical JSON: the order of its keys doesn't count, a byte does.
    expect(packageHash({ ...serverPackage })).toBe(packageHash(Object.fromEntries(Object.entries(serverPackage).reverse())))
    expect(trustOf(input({ approvalsOn: true, approvals: [approval], file: { ...serverPackage, files: [{ path: 'module.mjs', hash: createHash('sha256').update('export default {} ').digest('hex'), size: 19 }] } }))).toBeNull()
    expect(trustOf(input({ approvalsOn: true, approvals: [approval], file: { ...serverPackage, version: '1.0.1' } }))).toBeNull()
    // A revoked approval, or one for another module's name with the same hash, is none.
    expect(trustOf(input({ approvalsOn: true, approvals: [approvalOf(serverPackage, { revokedAt: '2026-10-22T10:00:00.000Z' })] }))).toBeNull()
    expect(trustOf(input({ approvalsOn: true, approvals: [approvalOf(serverPackage, { name: 'other' })] }))).toBeNull()
    // A signature wins over an approval of the same file.
    const signed = signModuleFile(serverPackage, keys.privateKeyPem, 'rg-digital')
    expect(trustOf(input({ file: signed, approvalsOn: true, approvals: [approvalOf(signed)] }))).toMatchObject({ by: 'signature' })
  })

  it('ignores approvals while SHADE_PACKAGE_APPROVAL is off', () => {
    expect(trustOf(input({ approvalsOn: false, approvals: [approvalOf(serverPackage)] }))).toBeNull()
    // Signatures are unaffected.
    expect(trustOf(input({ approvalsOn: false, file: signModuleFile(serverPackage, keys.privateKeyPem, 'rg-digital') }))).toMatchObject({ by: 'signature' })
  })

  it('trusts a server package signed by a release key of the image as official, with no approval (decision 0019 point 6.1)', () => {
    // The release job puts `kind: "package"` inside the signed bytes; only such a file is an official server package.
    const officialPackage = { ...serverPackage, kind: 'package' }
    const signed = signModuleFile(officialPackage, releaseKeys.privateKeyPem, 'main')
    expect(trustOf(input({ file: signed, releaseKeys: releaseKeyList }))).toEqual({ level: 'trusted', by: 'official', key: 'main' })
    // Trusted with no operator key and no approval: the release key alone carries it, beside `signature`, unchanged.
    expect(trustOf(input({ file: signed, releaseKeys: releaseKeyList, trustedKeys: [] }))).toEqual({ level: 'trusted', by: 'official', key: 'main' })
    expect(trustOf(input({ file: signed, releaseKeys: releaseKeyList, approvalsOn: true }))).toMatchObject({ by: 'official' })
    // Without `kind: "package"` the signed bytes are a preset, a sample or an index: never an official server package.
    expect(trustOf(input({ file: signModuleFile(serverPackage, releaseKeys.privateKeyPem, 'main'), releaseKeys: releaseKeyList }))).toBeNull()
    expect(trustOf(input({ file: signModuleFile({ ...serverPackage, kind: 'preset' }, releaseKeys.privateKeyPem, 'main'), releaseKeys: releaseKeyList }))).toBeNull()
    // A release key the image doesn't carry signs nothing here; an operator-signed package is unchanged with release keys listed.
    expect(trustOf(input({ file: signModuleFile({ ...serverPackage, kind: 'package' }, stranger.privateKeyPem, 'main'), releaseKeys: releaseKeyList }))).toBeNull()
    expect(trustOf(input({ file: signModuleFile(serverPackage, keys.privateKeyPem, 'rg-digital'), releaseKeys: releaseKeyList }))).toEqual({ level: 'trusted', by: 'signature', key: 'rg-digital' })
    // Changed after signing, or with an empty release list (the production list until the project's keys exist): not official.
    expect(trustOf(input({ file: { ...signed, version: '1.0.1' }, releaseKeys: releaseKeyList }))).toBeNull()
    expect(trustOf(input({ file: signed, releaseKeys: [] }))).toBeNull()
    // A sandbox package signed by a release key stays untrusted, and the signature names the release key.
    const boxed = signModuleFile(sandboxPackage, releaseKeys.privateKeyPem, 'main')
    expect(trustOf(input({ format: 1, file: boxed, releaseKeys: releaseKeyList }))).toEqual({ level: 'untrusted', by: 'sandbox', signedBy: 'main' })
  })

  it('leaves out a revoked package whatever signs it, and a revoked key signs nothing (decision 0019 point 6.4, batch RS6b)', () => {
    const officialPackage = { ...serverPackage, kind: 'package' }
    const signed = signModuleFile(officialPackage, releaseKeys.privateKeyPem, 'main')
    const revocations = { keys: [keyFingerprintFull(releaseKeys.publicKey)], packages: [] as string[] }
    // A revoked release key is no signer: the official package is left out, as a key taken out of the image's list is.
    expect(trustOf(input({ file: signed, releaseKeys: releaseKeyList, revocations }))).toBeNull()
    // A revoked operator key signs nothing either.
    const operatorSigned = signModuleFile(serverPackage, keys.privateKeyPem, 'rg-digital')
    expect(trustOf(input({ file: operatorSigned, revocations: { keys: [keyFingerprintFull(keys.publicKey)], packages: [] } }))).toBeNull()
    // A revoked package hash is left out even while its key is fine — and for a sandbox package too.
    const boxed = signModuleFile(sandboxPackage, keys.privateKeyPem, 'rg-digital')
    expect(trustOf(input({ file: signed, releaseKeys: releaseKeyList, revocations: { keys: [], packages: [packageHash(signed)] } }))).toBeNull()
    expect(trustOf(input({ format: 1, file: boxed, revocations: { keys: [], packages: [packageHash(boxed)] } }))).toBeNull()
    // An empty revocation list changes nothing.
    expect(trustOf(input({ file: signed, releaseKeys: releaseKeyList, revocations: { keys: [], packages: [] } }))).toEqual({ level: 'trusted', by: 'official', key: 'main' })
  })

  it('trusts a development folder only outside production', () => {
    expect(trustOf(input({ devFolder: '/work/shade-plugin-readme-cards' }))).toEqual({ level: 'trusted', by: 'development', folder: '/work/shade-plugin-readme-cards' })
    // Production refuses SHADE_DEV_MODULES (config.ts throws), so no folder is ever passed there; without one, the same
    // unsigned module doesn't run.
    const folders = devModuleFolders('../shade-plugin-readme-cards', '/work/shade')
    expect(devModulesRefusal('production', folders)).toMatch(/for development only/)
    expect(devModulesRefusal('development', folders)).toBeNull()
    expect(trustOf(input({ devFolder: null }))).toBeNull()
  })
})

describe('keyFingerprint', () => {
  it('names a key by the first 8 hex characters of SHA-256 of its bytes', () => {
    expect(keyFingerprint(keys.publicKey)).toMatch(/^[0-9a-f]{8}$/)
    expect(keyFingerprint(keys.publicKey)).not.toBe(keyFingerprint(stranger.publicKey))
    // Of the key's 32 bytes, not of its base64 text.
    expect(keyFingerprint('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=')).toBe('66687aad')
  })
})

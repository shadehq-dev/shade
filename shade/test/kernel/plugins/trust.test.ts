import { describe, expect, it } from 'vitest'
import { generatePluginKeys, signPluginFile } from '../../../features/plugin-manager/server/signatures.ts'
import { SandboxPackageFile } from '../../../features/plugin-manager/shared/untrusted.ts'
import { devPluginFolders, devPluginsRefusal } from '../../../kernel/plugins/dev.ts'
import { validatePlugin } from '../../../kernel/plugins/loader.ts'
import { keyFingerprint, packageHash } from '../../../kernel/plugins/signing.ts'
import { trustClaimProblems, trustOf, TRUST_CLAIM_KEYS, type TrustApproval, type TrustInput } from '../../../kernel/plugins/trust.ts'

/*
 * Trusted and untrusted plugins (decision 0011; plugin platform design §2, §8): `trustOf` works trust out from the
 * package and the instance's state only, and nothing a plugin writes claims it.
 */

const keys = generatePluginKeys()
const stranger = generatePluginKeys()
const trustedKeys = [{ name: 'rg-digital', publicKey: keys.publicKey }]

/** A server package (format 2) as `shade-plugin build` writes it, before signing. */
const serverPackage = { format: 2, name: 'readme-cards', version: '1.0.0', shade: '*', description: 'Cards', capabilities: {}, uses: [], adminPlaces: {}, files: { 'plugin.mjs': 'export default {}' } }
/** A sandbox package (format 1). */
const sandboxPackage = { format: 1, formatVersion: 2, name: 'greeter', version: '1.0.0', description: 'Greets', capabilities: {}, routes: [], code: 'export default {}' }

const input = (changes: Partial<TrustInput>): TrustInput => ({
  format: 2,
  file: serverPackage,
  trustedKeys,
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
    // What a plugin writes is never read for trust: a package that claims it, unsigned, still doesn't run.
    for (const key of TRUST_CLAIM_KEYS) {
      const claiming = { ...serverPackage, [key]: key === 'approval' ? { id: 'a1', hash: 'x' } : 'trusted' }
      expect(trustOf(input({ file: claiming }))).toBeNull()
      expect(trustOf(input({ format: 1, file: { ...sandboxPackage, [key]: true } }))).toEqual({ level: 'untrusted', by: 'sandbox', signedBy: null })
    }
    // And the claims are refused outright: as top-level keys of a manifest or a package …
    expect(trustClaimProblems({ name: 'x', trust: 'trusted', trusted: true, approval: {} })).toEqual([
      '"trust" is not allowed: SHADE decides whether a plugin is trusted, never the plugin',
      '"trusted" is not allowed: SHADE decides whether a plugin is trusted, never the plugin',
      '"approval" is not allowed: SHADE decides whether a plugin is trusted, never the plugin'
    ])
    expect(trustClaimProblems({ name: 'x', description: 'trusted', capabilities: {} })).toEqual([])
    // … by the loader, whatever the plugin's kind …
    for (const key of TRUST_CLAIM_KEYS) {
      const manifest = { name: 'claims-trust', version: '1.0.0', description: 'x', [key]: true } as never
      expect(() => validatePlugin(manifest)).toThrow(`"${key}" is not allowed: SHADE decides whether a plugin is trusted, never the plugin`)
      expect(() => validatePlugin(manifest, 'untrusted')).toThrow(`"${key}" is not allowed`)
    }
    // … and `sandbox`, which only the code building a sandbox package's plugin sets, on a trusted plugin …
    const boxed = { name: 'claims-sandbox', version: '1.0.0', description: 'x', sandbox: { author: null, capabilities: [], hosts: [], installedAt: '2026-11-26T10:00:00.000Z' } }
    expect(() => validatePlugin(boxed)).toThrow('"sandbox" is not allowed: SHADE sets it for sandbox packages only, never the plugin')
    expect(() => validatePlugin(boxed, 'untrusted')).not.toThrow()
    // … and by the sandbox package's strict schema.
    expect(SandboxPackageFile.safeParse(sandboxPackage).success).toBe(true)
    for (const key of TRUST_CLAIM_KEYS) expect(SandboxPackageFile.safeParse({ ...sandboxPackage, [key]: true }).success).toBe(false)
  })

  it('keeps a sandbox package untrusted, even when a trusted key signed it', () => {
    const signed = signPluginFile(sandboxPackage, keys.privateKeyPem, 'rg-digital')
    expect(trustOf(input({ format: 1, file: signed }))).toEqual({ level: 'untrusted', by: 'sandbox', signedBy: 'rg-digital' })
    // Approved, in a development folder: still untrusted. The format sets the ceiling.
    expect(trustOf(input({ format: 1, file: signed, approvalsOn: true, approvals: [approvalOf(signed)], devFolder: '/plugins/greeter' }))).toMatchObject({ level: 'untrusted' })
    // A key this instance doesn't trust, or a file changed after signing, is no signer.
    expect(trustOf(input({ format: 1, file: signPluginFile(sandboxPackage, stranger.privateKeyPem, 'rg-digital') }))).toEqual({ level: 'untrusted', by: 'sandbox', signedBy: null })
    expect(trustOf(input({ format: 1, file: { ...signed, description: 'Changed' } }))).toEqual({ level: 'untrusted', by: 'sandbox', signedBy: null })
  })

  it('does not run a server package that no trusted key signed and nobody approved', () => {
    const signed = signPluginFile(serverPackage, keys.privateKeyPem, 'rg-digital')
    expect(trustOf(input({ file: signed }))).toEqual({ level: 'trusted', by: 'signature', key: 'rg-digital' })
    // Unsigned; signed by a key the instance doesn't list; signed under a listed name with another key; changed after
    // signing; a signature that isn't one; a sandbox package passed off as a server package.
    expect(trustOf(input({ file: serverPackage }))).toBeNull()
    expect(trustOf(input({ file: signPluginFile(serverPackage, stranger.privateKeyPem, 'someone') }))).toBeNull()
    expect(trustOf(input({ file: signPluginFile(serverPackage, stranger.privateKeyPem, 'rg-digital') }))).toBeNull()
    expect(trustOf(input({ file: { ...signed, version: '1.0.1' } }))).toBeNull()
    expect(trustOf(input({ file: { ...serverPackage, signature: { key: 'rg-digital', value: 'AAAA' } } }))).toBeNull()
    expect(trustOf(input({ file: { ...serverPackage, signature: 'rg-digital' } }))).toBeNull()
    expect(trustOf(input({ file: signPluginFile({ ...serverPackage, format: 1 }, keys.privateKeyPem, 'rg-digital') }))).toBeNull()
    // The key is taken out of SHADE_TRUSTED_PLUGIN_KEYS: the package no longer runs.
    expect(trustOf(input({ file: signed, trustedKeys: [] }))).toBeNull()
  })

  it('trusts an approved package only for its hash: one changed byte is untrusted again', () => {
    const approval = approvalOf(serverPackage)
    expect(trustOf(input({ approvalsOn: true, approvals: [approval] }))).toEqual({
      level: 'trusted', by: 'approval', approvalId: 'a1', hash: packageHash(serverPackage), approvedBy: 'u1', approvedAt: '2026-10-21T10:00:00.000Z'
    })
    // The hash is SHA-256 of the whole package's canonical JSON: the order of its keys doesn't count, a byte does.
    expect(packageHash({ ...serverPackage })).toBe(packageHash(Object.fromEntries(Object.entries(serverPackage).reverse())))
    expect(trustOf(input({ approvalsOn: true, approvals: [approval], file: { ...serverPackage, files: { 'plugin.mjs': 'export default {} ' } } }))).toBeNull()
    expect(trustOf(input({ approvalsOn: true, approvals: [approval], file: { ...serverPackage, version: '1.0.1' } }))).toBeNull()
    // A revoked approval, or one for another plugin's name with the same hash, is none.
    expect(trustOf(input({ approvalsOn: true, approvals: [approvalOf(serverPackage, { revokedAt: '2026-10-22T10:00:00.000Z' })] }))).toBeNull()
    expect(trustOf(input({ approvalsOn: true, approvals: [approvalOf(serverPackage, { name: 'other' })] }))).toBeNull()
    // A signature wins over an approval of the same file.
    const signed = signPluginFile(serverPackage, keys.privateKeyPem, 'rg-digital')
    expect(trustOf(input({ file: signed, approvalsOn: true, approvals: [approvalOf(signed)] }))).toMatchObject({ by: 'signature' })
  })

  it('ignores approvals while SHADE_PLUGIN_APPROVAL is off', () => {
    expect(trustOf(input({ approvalsOn: false, approvals: [approvalOf(serverPackage)] }))).toBeNull()
    // Signatures are unaffected.
    expect(trustOf(input({ approvalsOn: false, file: signPluginFile(serverPackage, keys.privateKeyPem, 'rg-digital') }))).toMatchObject({ by: 'signature' })
  })

  it('trusts a development folder only outside production', () => {
    expect(trustOf(input({ devFolder: '/work/shade-plugin-readme-cards' }))).toEqual({ level: 'trusted', by: 'development', folder: '/work/shade-plugin-readme-cards' })
    // Production refuses SHADE_DEV_PLUGINS (config.ts throws), so no folder is ever passed there; without one, the same
    // unsigned plugin doesn't run.
    const folders = devPluginFolders('../shade-plugin-readme-cards', '/work/shade')
    expect(devPluginsRefusal('production', folders)).toMatch(/for development only/)
    expect(devPluginsRefusal('development', folders)).toBeNull()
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

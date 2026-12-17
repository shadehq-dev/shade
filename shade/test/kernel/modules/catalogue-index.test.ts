import { afterEach, describe, expect, it } from 'vitest'
import { generateModuleKeys, signModuleFile } from '../../../modules/packages/packages/server/signatures.ts'
import {
  applyRevocationList,
  checkIndexedPackage,
  emptyRevocationState,
  indexEntryOf,
  isKeyRevoked,
  isPackageRevoked,
  loadImageRevocations,
  parseImageRevocationsFile,
  revocationsOf,
  verifyCatalogueIndex,
  verifyRevocationList
} from '../../../kernel/modules/catalogue-index.ts'
import { keyFingerprintFull, packageHash } from '../../../kernel/modules/signing.ts'
import { setImageRevocationsForTesting } from '../../../exports/testing.ts'

/*
 * The signed catalogue index and the signed revocation list (decision 0019 points 5, 6.4 and 6.5, batch RS6b): only a
 * release key of the image signs them; a fetched package is checked against the index's hash, its own signature and
 * its SHADE range; a list only adds, the backup may revoke the main key, the main never the backup. The fixtures are
 * signed by a new test release key pair (main and backup), as the release job signs with the project's.
 */

// The test release keys: a `main` and a `backup` slot, as the image's release-keys.json gives them.
const main = generateModuleKeys()
const backup = generateModuleKeys()
const stranger = generateModuleKeys()
const releaseKeys = [
  { id: 'main', publicKey: main.publicKey, slot: 'main' as const },
  { id: 'backup', publicKey: backup.publicKey, slot: 'backup' as const }
]
// An operator's key: signs packages, never an index or a list.
const operator = generateModuleKeys()

/** A release-signed server package (the release job puts `kind: "package"` inside the signed bytes). */
const serverPackage = { format: 2, kind: 'package', name: 'readme-cards', version: '1.0.0', shade: '^1.0.0', description: 'Cards', capabilities: {}, uses: [], adminPlaces: {}, files: { 'module.mjs': 'export default {}' } }
const signedPackage = signModuleFile(serverPackage, main.privateKeyPem, 'main')
/** A second package, whose hash a later list revokes. */
const revokedPackage = signModuleFile({ ...serverPackage, name: 'old-cards', version: '0.9.0' }, main.privateKeyPem, 'main')

/** The signed index over the two packages, as the release job writes it. */
const indexFile = (sequence = 1) => signModuleFile({
  kind: 'index',
  sequence,
  date: '2026-12-16',
  packages: [
    { name: 'readme-cards', version: '1.0.0', sha256: packageHash(signedPackage), shade: '^1.0.0', signer: 'main' },
    { name: 'old-cards', version: '0.9.0', sha256: packageHash(revokedPackage), shade: '^1.0.0', signer: 'main' }
  ],
  flavours: []
}, main.privateKeyPem, 'main')

/** A signed revocation list. */
const listFile = (sequence: number, keys: { id: string, fingerprint: string }[], packages: string[], signer: { privateKeyPem: string, id: string }): Record<string, unknown> =>
  signModuleFile({ kind: 'revocations', sequence, date: '2026-12-17', keys, packages }, signer.privateKeyPem, signer.id)

const mainFingerprint = keyFingerprintFull(main.publicKey)
const backupFingerprint = keyFingerprintFull(backup.publicKey)

afterEach(() => setImageRevocationsForTesting())

describe('verifyCatalogueIndex', () => {
  it('reads an index a release key signed: its sequence, date, packages and signer', () => {
    const index = verifyCatalogueIndex(indexFile(), releaseKeys)
    expect(index).toMatchObject({ sequence: 1, date: '2026-12-16', signedBy: 'main' })
    expect(index.packages).toHaveLength(2)
    expect(indexEntryOf(index, 'readme-cards', '1.0.0')).toMatchObject({ sha256: packageHash(signedPackage), shade: '^1.0.0', signer: 'main' })
    expect(indexEntryOf(index, 'readme-cards')).toBeDefined()
    expect(indexEntryOf(index, 'nope')).toBeUndefined()
  })

  it('refuses a forged index: another key under the release key’s name, or a byte changed after signing', () => {
    expect(() => verifyCatalogueIndex(signModuleFile({ kind: 'index', sequence: 1, date: '2026-12-16', packages: [], flavours: [] }, stranger.privateKeyPem, 'main'), releaseKeys)).toThrow(/not signed by a release key/)
    const signed = indexFile()
    const tampered = { ...signed, packages: [{ name: 'readme-cards', version: '1.0.0', sha256: '0'.repeat(64), shade: '^1.0.0', signer: 'main' }] }
    expect(() => verifyCatalogueIndex(tampered, releaseKeys)).toThrow(/not signed by a release key/)
  })

  it('refuses an index signed by an operator key: only release keys sign the index', () => {
    const byOperator = signModuleFile({ kind: 'index', sequence: 1, date: '2026-12-16', packages: [], flavours: [] }, operator.privateKeyPem, 'rg-digital')
    expect(() => verifyCatalogueIndex(byOperator, releaseKeys)).toThrow(/not signed by a release key/)
    // An unsigned one, and one of another kind (a signed flavour is no index).
    expect(() => verifyCatalogueIndex({ kind: 'index', sequence: 1, date: '2026-12-16', packages: [], flavours: [] }, releaseKeys)).toThrow(/not valid/)
    expect(() => verifyCatalogueIndex(signModuleFile({ kind: 'flavour', sequence: 1, date: '2026-12-16' }, main.privateKeyPem, 'main'), releaseKeys)).toThrow(/not valid/)
  })

  it('refuses a malformed index: a bad range, a short hash, an unknown signer, a package listed twice', () => {
    const entry = { name: 'readme-cards', version: '1.0.0', sha256: packageHash(signedPackage), shade: '^1.0.0', signer: 'main' }
    const file = (packages: unknown[]) => signModuleFile({ kind: 'index', sequence: 1, date: '2026-12-16', packages, flavours: [] }, main.privateKeyPem, 'main')
    expect(() => verifyCatalogueIndex(file([{ ...entry, shade: 'not-a-range' }]), releaseKeys)).toThrow(/not valid/)
    expect(() => verifyCatalogueIndex(file([{ ...entry, sha256: 'abcd' }]), releaseKeys)).toThrow(/not valid/)
    expect(() => verifyCatalogueIndex(file([{ ...entry, signer: 'someone-else' }]), releaseKeys)).toThrow(/no release key/)
    expect(() => verifyCatalogueIndex(file([entry, entry]), releaseKeys)).toThrow(/twice/)
    expect(() => verifyCatalogueIndex(file([{ ...entry, version: '1.0' }]), releaseKeys)).toThrow(/not valid/)
  })
})

describe('checkIndexedPackage', () => {
  const index = verifyCatalogueIndex(indexFile(), releaseKeys)
  const entry = indexEntryOf(index, 'readme-cards', '1.0.0')!

  it('accepts the package the index signed: hash, own signature, name, version and SHADE range all check out', () => {
    expect(checkIndexedPackage(signedPackage, entry, '1.2.3', releaseKeys)).toEqual({ ok: true, signer: 'main' })
  })

  it('refuses a package whose hash differs from the index’s', () => {
    const changed = { ...signedPackage, description: 'Changed after the index was written' }
    expect(checkIndexedPackage(changed, entry, '1.2.3', releaseKeys)).toEqual({ problem: expect.stringMatching(/hash .* is not the index's/) })
    // A different version of the same module names another version than the entry.
    const otherVersion = signModuleFile({ ...serverPackage, version: '1.0.1' }, main.privateKeyPem, 'main')
    expect(checkIndexedPackage(otherVersion, entry, '1.2.3', releaseKeys)).toEqual({ problem: expect.stringMatching(/names readme-cards@1\.0\.1/) })
  })

  it('refuses a version outside the SHADE range: the package’s own and the index’s', () => {
    // The running SHADE is 0.9.0, the package works with ^1.0.0.
    expect(checkIndexedPackage(signedPackage, entry, '0.9.0', releaseKeys)).toEqual({ problem: expect.stringMatching(/works with SHADE \^1\.0\.0/) })
    // The index’s own range may exclude it while the file’s covers it.
    const narrow = { ...entry, shade: '^2.0.0' }
    expect(checkIndexedPackage(signedPackage, narrow, '1.2.3', releaseKeys)).toEqual({ problem: expect.stringMatching(/index's SHADE range/) })
  })

  it('refuses a package whose own signature is not the entry’s signer, or not a release key at all', () => {
    const byOperator = signModuleFile({ ...serverPackage, kind: 'package' }, operator.privateKeyPem, 'rg-digital')
    expect(checkIndexedPackage(byOperator, { ...entry, sha256: packageHash(byOperator) }, '1.2.3', releaseKeys)).toEqual({ problem: expect.stringMatching(/not by a release key/) })
    const byBackup = signModuleFile(serverPackage, backup.privateKeyPem, 'backup')
    // Same content signed by the backup key: the hash matches an entry for it, the signer does not.
    expect(checkIndexedPackage(byBackup, { ...entry, sha256: packageHash(byBackup) }, '1.2.3', releaseKeys)).toEqual({ problem: expect.stringMatching(/signed by "backup"/) })
    // A signed flavour file is no package.
    expect(checkIndexedPackage(signModuleFile({ kind: 'flavour', name: 'website' }, main.privateKeyPem, 'main'), entry, '1.2.3', releaseKeys)).toEqual({ problem: expect.stringMatching(/not a package/) })
  })
})

describe('verifyRevocationList', () => {
  it('reads a list a release key signed, with its sequence, keys and package hashes', () => {
    const list = listFile(3, [{ id: 'main', fingerprint: mainFingerprint }], [packageHash(revokedPackage)], { privateKeyPem: backup.privateKeyPem, id: 'backup' })
    expect(verifyRevocationList(list, releaseKeys)).toMatchObject({ sequence: 3, date: '2026-12-17', signedBy: 'backup', keys: [{ id: 'main', fingerprint: mainFingerprint }], packages: [packageHash(revokedPackage)] })
  })

  it('refuses a list an operator key signed: only release keys sign the list', () => {
    const byOperator = listFile(1, [], [], { privateKeyPem: operator.privateKeyPem, id: 'rg-digital' })
    expect(() => verifyRevocationList(byOperator, releaseKeys)).toThrow(/not signed by a release key/)
  })

  it('refuses a list the main key signs that revokes the backup: the main key can never revoke the backup', () => {
    const byMain = listFile(1, [{ id: 'backup', fingerprint: backupFingerprint }], [], { privateKeyPem: main.privateKeyPem, id: 'main' })
    expect(() => verifyRevocationList(byMain, releaseKeys)).toThrow(/main key .* can never revoke the backup/)
    // … whether the entry names the backup by fingerprint or only by id …
    const byId = listFile(1, [{ id: 'backup', fingerprint: 'f'.repeat(64) }], [], { privateKeyPem: main.privateKeyPem, id: 'main' })
    expect(() => verifyRevocationList(byId, releaseKeys)).toThrow(/can never revoke the backup/)
    // … and the backup may revoke the main.
    expect(() => verifyRevocationList(listFile(1, [{ id: 'main', fingerprint: mainFingerprint }], [], { privateKeyPem: backup.privateKeyPem, id: 'backup' }), releaseKeys)).not.toThrow()
    // A main-signed list that revokes nobody stays valid.
    expect(() => verifyRevocationList(listFile(1, [{ id: 'old', fingerprint: keyFingerprintFull(stranger.publicKey) }], [], { privateKeyPem: main.privateKeyPem, id: 'main' }), releaseKeys)).not.toThrow()
  })

  it('refuses a malformed list', () => {
    const file = (changes: Record<string, unknown>) => signModuleFile({ kind: 'revocations', sequence: 1, date: '2026-12-17', keys: [], packages: [], ...changes }, backup.privateKeyPem, 'backup')
    expect(() => verifyRevocationList(file({ sequence: 0 }), releaseKeys)).toThrow(/not valid/)
    expect(() => verifyRevocationList(file({ date: '17-12-2026' }), releaseKeys)).toThrow(/not valid/)
    expect(() => verifyRevocationList(file({ keys: [{ id: 'main', fingerprint: 'xyz' }] }), releaseKeys)).toThrow(/not valid/)
    expect(() => verifyRevocationList(file({ keys: [{ id: 'main', fingerprint: mainFingerprint }, { id: 'main', fingerprint: mainFingerprint }] }), releaseKeys)).toThrow(/twice/)
    expect(() => verifyRevocationList(file({ packages: ['a'.repeat(64), 'a'.repeat(64)] }), releaseKeys)).toThrow(/twice/)
  })
})

describe('applyRevocationList (a list only adds)', () => {
  const list1 = verifyRevocationList(listFile(1, [{ id: 'main', fingerprint: mainFingerprint }], [], { privateKeyPem: backup.privateKeyPem, id: 'backup' }), releaseKeys)
  const list2 = verifyRevocationList(listFile(2, [{ id: 'main', fingerprint: mainFingerprint }, { id: 'old', fingerprint: keyFingerprintFull(stranger.publicKey) }], [packageHash(revokedPackage)], { privateKeyPem: backup.privateKeyPem, id: 'backup' }), releaseKeys)

  it('applies a newer list and reports what it added', () => {
    const first = applyRevocationList(emptyRevocationState(), list1, releaseKeys)
    expect(first.state.sequence).toBe(1)
    expect(first.added).toEqual([{ kind: 'key', value: mainFingerprint, keyId: 'main', sequence: 1 }])
    expect(isKeyRevoked(first.state, main.publicKey)).toBe(true)
    expect(isKeyRevoked(first.state, backup.publicKey)).toBe(false)
    const second = applyRevocationList(first.state, list2, releaseKeys)
    expect(second.state.sequence).toBe(2)
    expect(second.added).toEqual([
      { kind: 'key', value: keyFingerprintFull(stranger.publicKey), keyId: 'old', sequence: 2 },
      { kind: 'package', value: packageHash(revokedPackage), keyId: null, sequence: 2 }
    ])
    expect(isPackageRevoked(second.state, revokedPackage)).toBe(true)
    expect(isPackageRevoked(second.state, signedPackage)).toBe(false)
    expect(revocationsOf(second.state)).toEqual({ keys: [mainFingerprint, keyFingerprintFull(stranger.publicKey)], packages: [packageHash(revokedPackage)] })
  })

  it('refuses an older list: it changes nothing', () => {
    const state = applyRevocationList(emptyRevocationState(), list2, releaseKeys).state
    const older = applyRevocationList(state, list1, releaseKeys)
    expect(older.added).toEqual([])
    expect(older.state).toBe(state)
    // An equal sequence is refused too: only a strictly higher one adds.
    const same = applyRevocationList(state, list2, releaseKeys)
    expect(same.added).toEqual([])
    expect(same.state).toBe(state)
  })

  it('refuses a newer list that leaves out an entry the state has', () => {
    const state = applyRevocationList(emptyRevocationState(), list2, releaseKeys).state
    const dropping = verifyRevocationList(listFile(3, [{ id: 'main', fingerprint: mainFingerprint }], [], { privateKeyPem: backup.privateKeyPem, id: 'backup' }), releaseKeys)
    expect(() => applyRevocationList(state, dropping, releaseKeys)).toThrow(/leaves out a revoked/)
  })

  it('refuses a list whose signer is revoked already: the release key leaked, only the backup signs now', () => {
    const state = applyRevocationList(emptyRevocationState(), list1, releaseKeys).state
    // list1 revoked the main key; a list the main key signs now is refused.
    const byRevokedMain = verifyRevocationList(listFile(2, [], [packageHash(signedPackage)], { privateKeyPem: main.privateKeyPem, id: 'main' }), releaseKeys)
    expect(() => applyRevocationList(state, byRevokedMain, releaseKeys)).toThrow(/revoked already/)
    // The backup's next list still applies.
    const byBackup = verifyRevocationList(listFile(2, [{ id: 'main', fingerprint: mainFingerprint }], [packageHash(signedPackage)], { privateKeyPem: backup.privateKeyPem, id: 'backup' }), releaseKeys)
    expect(applyRevocationList(state, byBackup, releaseKeys).state.sequence).toBe(2)
  })
})

describe('the image’s revocation list', () => {
  it('ships as null until the release job signs the first list: no revocations', () => {
    expect(parseImageRevocationsFile(null, releaseKeys)).toBeNull()
    // The shipped revocations.json parses to no list.
    expect(loadImageRevocations(releaseKeys)).toBeNull()
  })

  it('reads and verifies the image’s list; the test-only setter replaces it (exported from @shadestack/core/testing alone)', () => {
    const list = listFile(1, [{ id: 'main', fingerprint: mainFingerprint }], [], { privateKeyPem: backup.privateKeyPem, id: 'backup' })
    setImageRevocationsForTesting(list)
    expect(loadImageRevocations(releaseKeys)).toMatchObject({ sequence: 1, signedBy: 'backup' })
    setImageRevocationsForTesting(null)
    expect(loadImageRevocations(releaseKeys)).toBeNull()
    setImageRevocationsForTesting()
    expect(loadImageRevocations(releaseKeys)).toBeNull()
    // A broken image file is an error, not "no list".
    setImageRevocationsForTesting({ kind: 'revocations' })
    expect(() => loadImageRevocations(releaseKeys)).toThrow(/not valid/)
  })
})

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { setImageRevocationsForTesting } from '../../../../../exports/testing.ts'
import { applyFetchedRevocationList, revocationsAtStart, storedRevocationState } from '../../../../../modules/packages/packages/server/revocations.ts'
import { contentsByHash, storeFiles } from '../../../../../modules/packages/packages/server/file-store.ts'
import { inspectModulePackage, modulePackagesForStart } from '../../../../../modules/packages/packages/server/packages.ts'
import { signModuleFile, generateModuleKeys } from '../../../../../modules/packages/packages/server/signatures.ts'
import { keyFingerprintFull, packageHash } from '../../../../../kernel/modules/signing.ts'
import { revocationsOf } from '../../../../../kernel/modules/catalogue-index.ts'
import { buildModulePackage, signModulePackage, type ModulePackage } from '../../../../../module-sdk/tools/package.ts'
import { testActor, testContext } from '../../../../testing/context.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { fileURLToPath } from 'node:url'

/*
 * The revocations in force (decision 0019 points 6.4 and 6.5, batch RS6b): the image's signed list is applied at
 * start and stored in `module_revocations` (adds only, so it survives a restart); a fetched list is verified and
 * applied the same way; a revoked key's or hash's package is left out at the next start, as a removed operator
 * key's is, and the Modules screen's reason says so.
 */

const probe = fileURLToPath(new URL('../../../../testing/fixtures/modules/dev-probe', import.meta.url))

// The test release keys, as the image's release-keys.json gives them: a `main` and a `backup`.
const main = generateModuleKeys()
const backup = generateModuleKeys()
const releaseKeys = [
  { id: 'main', publicKey: main.publicKey, slot: 'main' as const },
  { id: 'backup', publicKey: backup.publicKey, slot: 'backup' as const }
]
const mainFingerprint = keyFingerprintFull(main.publicKey)
const backupFingerprint = keyFingerprintFull(backup.publicKey)

/** A signed revocation list, as the release job writes it. */
const listFile = (sequence: number, keys: { id: string, fingerprint: string }[], packages: string[], signer = backup, id = 'backup'): Record<string, unknown> =>
  signModuleFile({ kind: 'revocations', sequence, date: '2026-12-17', keys, packages }, signer.privateKeyPem, id)

describe('the revocations at start and from the catalogue (decision 0019 points 6.4 and 6.5, batch RS6b)', () => {
  let test: TestDatabase
  let manifest: ModulePackage
  let files: Map<string, Buffer>

  const ctx = (): ServiceContext => testContext(test.db, { actor: testActor('admin'), trustedModuleKeys: [], releaseKeys })
  /** An official package: signed by the test release key, `kind: "package"` inside the signed bytes. */
  const official = (name = 'revoked-probe') => signModulePackage({ ...manifest, name, kind: 'package' } as unknown as ModulePackage, main.privateKeyPem, 'main')

  beforeAll(async () => {
    test = await createTestDatabase()
    const built = await buildModulePackage(probe)
    manifest = built.manifest
    files = built.files
    // The packages the tests insert by hand resolve their files from storage, as an installed package's do.
    await storeFiles(test.owner, contentsByHash(manifest, files))
  }, 60_000)
  afterAll(async () => {
    await test.drop()
  })
  afterEach(async () => {
    setImageRevocationsForTesting()
    await test.owner.delete(tables.moduleRevocations)
    await test.owner.delete(tables.modulePackages)
  })

  it('applies the image’s list at start and keeps it stored, adds only: applying it again adds nothing', async () => {
    const list = listFile(1, [{ id: 'main', fingerprint: mainFingerprint }], [])
    setImageRevocationsForTesting(list)
    const state = await revocationsAtStart(test, releaseKeys)
    expect(state.sequence).toBe(1)
    expect([...state.keys.entries()]).toEqual([[mainFingerprint, 'main']])
    // Stored, so a fetched list survives a restart: the rows are there.
    expect(await test.owner.select({ kind: tables.moduleRevocations.kind, value: tables.moduleRevocations.value, keyId: tables.moduleRevocations.keyId, sequence: tables.moduleRevocations.sequence }).from(tables.moduleRevocations))
      .toEqual([{ kind: 'key', value: mainFingerprint, keyId: 'main', sequence: 1 }])
    // At the next start the image's list applies again over the stored rows: nothing new.
    const again = await revocationsAtStart(test, releaseKeys)
    expect(again).toEqual(state)
    expect((await storedRevocationState(test)).sequence).toBe(1)
    // No image list (the shipped revocations.json is null): the stored ones alone.
    setImageRevocationsForTesting()
    expect((await revocationsAtStart(test, releaseKeys)).sequence).toBe(1)
  })

  it('refuses a fetched list the main key signed that revokes the backup, and a malformed one', async () => {
    const byMain = listFile(1, [{ id: 'backup', fingerprint: backupFingerprint }], [], main, 'main')
    await expect(applyFetchedRevocationList(test, byMain, releaseKeys)).rejects.toThrow(/can never revoke the backup/)
    await expect(applyFetchedRevocationList(test, { kind: 'revocations' }, releaseKeys)).rejects.toThrow(/not valid/)
    // An operator key's list is refused: only release keys sign.
    const operator = generateModuleKeys()
    const byOperator = signModuleFile({ kind: 'revocations', sequence: 1, date: '2026-12-17', keys: [], packages: [] }, operator.privateKeyPem, 'rg-digital')
    await expect(applyFetchedRevocationList(test, byOperator, releaseKeys)).rejects.toThrow(/not signed by a release key/)
    expect(await test.owner.select().from(tables.moduleRevocations)).toEqual([])
  })

  it('applies a newer fetched list, refuses an older one and one that drops an entry', async () => {
    const first = await applyFetchedRevocationList(test, listFile(1, [{ id: 'main', fingerprint: mainFingerprint }], []), releaseKeys)
    expect(first.sequence).toBe(1)
    const second = await applyFetchedRevocationList(test, listFile(2, [{ id: 'main', fingerprint: mainFingerprint }, { id: 'old', fingerprint: keyFingerprintFull(generateModuleKeys().publicKey) }], [packageHash(official())]), releaseKeys)
    expect(second.sequence).toBe(2)
    expect(second.packages.size).toBe(1)
    // An older list is refused: the state does not go back.
    const older = await applyFetchedRevocationList(test, listFile(1, [{ id: 'main', fingerprint: mainFingerprint }], []), releaseKeys)
    expect(older.sequence).toBe(2)
    // A newer list that drops a stored entry is refused.
    await expect(applyFetchedRevocationList(test, listFile(3, [{ id: 'main', fingerprint: mainFingerprint }], []), releaseKeys)).rejects.toThrow(/leaves out/)
    expect((await storedRevocationState(test)).sequence).toBe(2)
  })

  it('leaves a revoked hash’s package out at the next start, and the Modules screen’s reason says so', async () => {
    const file = official()
    await test.owner.insert(tables.modulePackages).values({ name: 'revoked-probe', version: manifest.version, package: file, signedBy: 'main', signer: 'official' })
    expect((await modulePackagesForStart(test, [], { releaseKeys, revocations: { keys: [], packages: [] } })).packages.map(item => item.pkg.name)).toEqual(['revoked-probe'])
    // A list revokes the package's hash; at the next start it is left out.
    const state = await applyFetchedRevocationList(test, listFile(1, [], [packageHash(file)]), releaseKeys)
    const atStart = await modulePackagesForStart(test, [], { releaseKeys, revocations: revocationsOf(state) })
    expect(atStart.packages).toEqual([])
    expect(atStart.skipped).toEqual([{ name: 'revoked-probe', version: manifest.version, reason: 'revoked', detail: expect.stringMatching(/hash is on the revocation list/) }])
    // Installing that package again is refused too.
    await expect(inspectModulePackage(ctx(), file, files)).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringMatching(/hash is on the revocation list/) })
  })

  it('leaves a revoked key’s packages out at the next start, and refuses the revoked key’s own later lists', async () => {
    const file = official('key-probe')
    await test.owner.insert(tables.modulePackages).values({ name: 'key-probe', version: manifest.version, package: file, signedBy: 'main', signer: 'official' })
    // The backup revokes the main key; the official package signed by it is left out at the next start.
    const state = await applyFetchedRevocationList(test, listFile(1, [{ id: 'main', fingerprint: mainFingerprint }], []), releaseKeys)
    const atStart = await modulePackagesForStart(test, [], { releaseKeys, revocations: revocationsOf(state) })
    expect(atStart.packages).toEqual([])
    expect(atStart.skipped).toEqual([{ name: 'key-probe', version: manifest.version, reason: 'revoked', detail: expect.stringMatching(/signing key "main" is on the revocation list/) }])
    // A list the revoked main key signs afterwards is refused.
    await expect(applyFetchedRevocationList(test, listFile(2, [{ id: 'main', fingerprint: mainFingerprint }], [], main, 'main'), releaseKeys)).rejects.toThrow(/revoked already/)
    // The backup's next list still applies.
    expect((await applyFetchedRevocationList(test, listFile(2, [{ id: 'main', fingerprint: mainFingerprint }], [], backup, 'backup'), releaseKeys)).sequence).toBe(2)
  })
})

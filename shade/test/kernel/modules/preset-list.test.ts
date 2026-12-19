import { describe, expect, it } from 'vitest'

import { generateModuleKeys, signModuleFile } from '../../../modules/packages/packages/server/signatures.ts'
import { checkIndexedPackage, verifyCatalogueIndex, type CatalogueIndex } from '../../../kernel/modules/catalogue-index.ts'
import { checkPresetList, verifyPresetList } from '../../../kernel/modules/preset-list.ts'
import { packageHash } from '../../../kernel/modules/signing.ts'

/*
 * The signed, resolved preset list (decision 0019 point 15.7, batch RS6c): the release job signs the list a release
 * key resolves from the preset's manifest; the instance checks the signature, then the list again at install — the
 * closure against the manifest, each package's version and hash against the signed index, the order the resolver
 * gives — before it fetches anything the list doesn't name.
 */

// The test release key (the release job's stand-in) and an operator's key, which signs packages only.
const main = generateModuleKeys()
const operator = generateModuleKeys()
const releaseKeys = [{ id: 'main', publicKey: main.publicKey, slot: 'main' as const }]

// Two official packages: signups builds on leaflets (decision 0012).
const websitePackage = { format: 2, kind: 'package', name: 'leaflets', version: '1.2.0', shade: '*', description: 'The leaflets module.', capabilities: {}, uses: [], adminPlaces: {}, files: { 'module.mjs': 'export default {}' } }
const formsPackage = { ...websitePackage, kind: 'package', name: 'signups', version: '1.0.3', requires: { leaflets: '^1.0.0' } }
const signedLeaflets = signModuleFile(websitePackage, main.privateKeyPem, 'main')
const signedSignups = signModuleFile(formsPackage, main.privateKeyPem, 'main')

/** The signed index over the two packages, with the leaflets preset's manifest. */
const manifest = {
  id: 'leaflets',
  title: { en: 'A leaflets' },
  language: 'en',
  starter: 'owner',
  sampleContent: true,
  modules: ['search'],
  packages: [{ name: 'leaflets', range: '^1.0.0' }, { name: 'signups', range: '^1.0.0' }]
}
const indexFile = () => signModuleFile({
  kind: 'index',
  sequence: 7,
  date: '2026-12-16',
  packages: [
    { name: 'leaflets', version: '1.2.0', sha256: packageHash(signedLeaflets), shade: '*', signer: 'main' },
    { name: 'signups', version: '1.0.3', sha256: packageHash(signedSignups), shade: '*', signer: 'main' }
  ],
  presets: [manifest]
}, main.privateKeyPem, 'main')
const index: CatalogueIndex = verifyCatalogueIndex(indexFile(), releaseKeys)

/** The preset's signed, resolved list, as the release job writes it: the closure, in install order. */
const listFile = (modules: unknown[] = [
  { name: 'leaflets', version: '1.2.0', sha256: packageHash(signedLeaflets) },
  { name: 'signups', version: '1.0.3', sha256: packageHash(signedSignups), requires: ['leaflets'] },
  { name: 'search' }
]) => signModuleFile({ kind: 'preset', id: 'leaflets', sequence: 3, date: '2026-12-16', modules }, main.privateKeyPem, 'main')

const KNOWN_BUILTINS = ['search', 'notify', 'webhooks']

describe('verifyPresetList', () => {
  it('reads a list a release key signed: its id, sequence, modules and signer', () => {
    const list = verifyPresetList(listFile(), releaseKeys)
    expect(list).toMatchObject({ id: 'leaflets', sequence: 3, signedBy: 'main' })
    expect(list.modules.map(entry => entry.name)).toEqual(['leaflets', 'signups', 'search'])
  })

  it('refuses a forged list: another key under the release key’s name, or a byte changed after signing', () => {
    const byStranger = signModuleFile({ kind: 'preset', id: 'leaflets', sequence: 3, date: '2026-12-16', modules: [] }, operator.privateKeyPem, 'main')
    expect(() => verifyPresetList(byStranger, releaseKeys)).toThrow(/not signed by a release key/)
    const tampered = { ...listFile(), modules: [{ name: 'leaflets', version: '9.9.9', sha256: '0'.repeat(64) }] }
    expect(() => verifyPresetList(tampered, releaseKeys)).toThrow(/not signed by a release key/)
  })

  it('refuses a malformed list: another kind, a module twice, a package naming only one of version and hash', () => {
    expect(() => verifyPresetList(signModuleFile({ kind: 'index', id: 'leaflets', sequence: 3, date: '2026-12-16', modules: [] }, main.privateKeyPem, 'main'), releaseKeys)).toThrow(/not valid/)
    expect(() => verifyPresetList(listFile([{ name: 'search' }, { name: 'search' }]), releaseKeys)).toThrow(/twice/)
    expect(() => verifyPresetList(listFile([{ name: 'leaflets', version: '1.2.0' }]), releaseKeys)).toThrow(/not valid/)
  })
})

describe('checkPresetList', () => {
  const list = verifyPresetList(listFile(), releaseKeys)

  it('accepts the list the resolver gives: the closure in install order, versions and hashes against the index', () => {
    const checked = checkPresetList(list, manifest, index, KNOWN_BUILTINS)
    expect('problem' in checked).toBe(false)
    if (!('problem' in checked)) {
      expect(checked.plan.packages.map(item => `${item.module.name}@${item.module.version}`)).toEqual(['leaflets@1.2.0', 'signups@1.0.3'])
      expect(checked.plan.builtins).toEqual(['search'])
      // The fetched packages pass the index's own check (RS6b).
      expect(checkIndexedPackage(signedLeaflets, index.packages[0]!, '0.1.0-next.2', releaseKeys)).toEqual({ ok: true, signer: 'main' })
    }
  })

  it('refuses a list whose closure differs from the manifest’s: an extra module, a missing one, a wrong order', () => {
    const extra = verifyPresetList(listFile([...list.modules, { name: 'extra', version: '1.0.0', sha256: packageHash(signedLeaflets) }]), releaseKeys)
    expect(checkPresetList(extra, manifest, index, KNOWN_BUILTINS)).toEqual({ problem: expect.stringMatching(/nothing in the preset requires/) })
    const missing = verifyPresetList(listFile(list.modules.filter(entry => entry.name !== 'signups')), releaseKeys)
    expect(checkPresetList(missing, manifest, index, KNOWN_BUILTINS)).toEqual({ problem: expect.stringMatching(/manifest names "signups"/) })
    // signups before leaflets: not the order the resolver gives, and its requirement is later in the list.
    const wrongOrder = verifyPresetList(listFile([list.modules[1], list.modules[0], list.modules[2]]), releaseKeys)
    expect(checkPresetList(wrongOrder, manifest, index, KNOWN_BUILTINS)).toEqual({ problem: expect.stringMatching(/after "signups"|order the module resolver gives/) })
  })

  it('refuses a version the index doesn’t hold, or a hash the index lists differently', () => {
    const otherVersion = verifyPresetList(listFile([{ name: 'leaflets', version: '1.3.0', sha256: packageHash(signedLeaflets) }, ...list.modules.slice(1)]), releaseKeys)
    expect(checkPresetList(otherVersion, manifest, index, KNOWN_BUILTINS)).toEqual({ problem: expect.stringMatching(/index holds no leaflets@1\.3\.0/) })
    const wrongHash = verifyPresetList(listFile([{ name: 'leaflets', version: '1.2.0', sha256: packageHash(signedSignups) }, ...list.modules.slice(1)]), releaseKeys)
    expect(checkPresetList(wrongHash, manifest, index, KNOWN_BUILTINS)).toEqual({ problem: expect.stringMatching(/hash of leaflets@1\.2\.0 is not the index's/) })
  })

  it('refuses a root package outside the preset’s range, and a built-in this SHADE doesn’t know', () => {
    const wide = { ...manifest, packages: [{ name: 'leaflets', range: '^2.0.0' }, { name: 'signups', range: '^1.0.0' }] }
    expect(checkPresetList(list, wide, index, KNOWN_BUILTINS)).toEqual({ problem: expect.stringMatching(/outside the preset's range/) })
    expect(checkPresetList(list, manifest, index, ['notify'])).toEqual({ problem: expect.stringMatching(/no built-in module/) })
  })

  it('refuses a list for another preset than the manifest the index carries', () => {
    const other = verifyPresetList(signModuleFile({ kind: 'preset', id: 'shop', sequence: 3, date: '2026-12-16', modules: [] }, main.privateKeyPem, 'main'), releaseKeys)
    expect(checkPresetList(other, manifest, index, KNOWN_BUILTINS)).toEqual({ problem: expect.stringMatching(/the index's manifest says "leaflets"/) })
  })
})

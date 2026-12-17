import { afterEach, describe, expect, it } from 'vitest'
import { generateModuleKeys } from '../../../modules/packages/packages/server/signatures.ts'
import { loadReleaseKeys, parseReleaseKeysFile, setReleaseKeysForTesting } from '../../../kernel/modules/release-keys.ts'
import { setReleaseKeysForTesting as setterFromTestingEntry } from '../../../exports/testing.ts'

/*
 * The release keys of the image (decision 0019 point 6.1, batch RS6a): `release-keys.json` beside the module is read
 * at start, never from the environment; tests put a test list in through `setReleaseKeysForTesting`, exported only from
 * `@shadestack/core/testing` (the architecture test holds that no production entry point reaches it).
 */

const keys = generateModuleKeys()

afterEach(() => setReleaseKeysForTesting(null))

describe('parseReleaseKeysFile', () => {
  it('reads the shipped file: the project’s main and backup keys', () => {
    expect(parseReleaseKeysFile({ main: null, backup: null })).toEqual([])
    // The shipped release-keys.json carries the project's keys in their slots.
    expect(loadReleaseKeys()).toEqual([
      expect.objectContaining({ id: 'main', slot: 'main' }),
      expect.objectContaining({ id: 'backup', slot: 'backup' }),
    ])
  })

  it('reads each slot’s key, with its id and a 32-byte Ed25519 public key', () => {
    expect(parseReleaseKeysFile({ main: { id: 'main', publicKey: keys.publicKey }, backup: null })).toEqual([{ id: 'main', publicKey: keys.publicKey, slot: 'main' }])
    // Key ids may be `main-2` and so on.
    expect(parseReleaseKeysFile({ main: { id: 'main-2', publicKey: keys.publicKey }, backup: { id: 'backup', publicKey: keys.publicKey } })).toHaveLength(2)
  })

  it('refuses what is not a key list', () => {
    for (const broken of [null, 'x', [], { main: 'main' }, { main: { id: 'main' } }, { main: { id: 'main', publicKey: 'AAAA' } }, { main: { id: 'Main', publicKey: keys.publicKey } }, { main: { id: 'main', publicKey: 'not-base64!!' } }]) {
      expect(() => parseReleaseKeysFile(broken)).toThrow(/release-keys\.json/)
    }
  })
})

describe('loadReleaseKeys / setReleaseKeysForTesting', () => {
  it('the test-only setter puts a test list in and clears it again; the testing entry point exports it', () => {
    expect(setterFromTestingEntry).toBe(setReleaseKeysForTesting)
    const shipped = loadReleaseKeys()
    setReleaseKeysForTesting([{ id: 'main', publicKey: keys.publicKey, slot: 'main' }])
    expect(loadReleaseKeys()).toEqual([{ id: 'main', publicKey: keys.publicKey, slot: 'main' }])
    setReleaseKeysForTesting(null)
    expect(loadReleaseKeys()).toEqual(shipped)
  })
})

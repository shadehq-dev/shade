import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { publicKeyOf } from './signing.ts'

/*
 * The release keys the image carries (decision 0019 point 6.1, batch RS6a): the public keys the project signs its own
 * packages, the catalogue and the flavours with, on the maintainer's machine — a `main` and a `backup`, each with an id
 * (`main`, `main-2`, …). They ship in `release-keys.json` beside this file, and SHADE reads that file at start,
 * never from the environment: a production container has no way to add a key, only a new image brings a new one.
 * Until the project's keys exist the production list is empty (`main` and `backup` null), so no package is official
 * and everything works as without them. Tests put a test list in through `setReleaseKeysForTesting`, exported only from
 * `@shadestack/core/testing` (the architecture test holds that no production entry point reaches it). The file is
 * read beside this module or one folder up, so the built server finds it next to its entries and chunks alike
 * (`apps/api/scripts/build.mjs` copies it there; the image carries the build's output). Server only.
 */

/** A release key as the image's file gives it: an id and the raw 32-byte Ed25519 public key in base64. */
export interface ReleaseKey {
  /** The key's id: `main`, `backup`, or a later one (`main-2`): what a signed file names in its signature. */
  id: string
  /** The raw 32-byte Ed25519 public key in base64. */
  publicKey: string
  /**
   * The slot the image's file gives the key: `main` or `backup` (batch RS6b, decision 0019 points 6.4 and 6.5: the
   * backup may revoke the main key, the main key never the backup, so which slot a key holds decides what its lists
   * may revoke).
   */
  slot: 'main' | 'backup'
}

/** The shipped `release-keys.json`: each slot null until the project's key exists. */
interface ReleaseKeysFile {
  main: ReleaseKey | null
  backup: ReleaseKey | null
}

/** Where the file is: beside this module, or one folder up (the built server's chunks), whichever exists. */
function releaseKeysFile(): string {
  for (const url of [new URL('./release-keys.json', import.meta.url), new URL('../release-keys.json', import.meta.url)]) {
    const path = fileURLToPath(url)
    if (existsSync(path)) return path
  }
  throw new Error(`The image's release-keys.json is missing beside ${fileURLToPath(import.meta.url)}: a SHADE image carries it`)
}

/**
 * The release keys of a parsed `release-keys.json`: each slot's key, null slots left out. Throws when the file is not
 * one: a broken image file stops the start instead of running with no official signer by accident.
 */
export function parseReleaseKeysFile(json: unknown): ReleaseKey[] {
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('release-keys.json: not an object')
  const file = json as Partial<ReleaseKeysFile>
  const keys: ReleaseKey[] = []
  for (const slot of ['main', 'backup'] as const) {
    const entry = file[slot]
    if (entry === null || entry === undefined) continue
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)
      || typeof entry.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(entry.id)
      || typeof entry.publicKey !== 'string' || Buffer.from(entry.publicKey, 'base64').length !== 32) {
      throw new Error(`release-keys.json: "${slot}" is not null or a key with an id and a 32-byte Ed25519 public key`)
    }
    try {
      // Throws when the value is no Ed25519 public key.
      publicKeyOf(entry.publicKey)
    } catch (error) {
      throw new Error(`release-keys.json: the public key of "${slot}" is not an Ed25519 public key`, { cause: error })
    }
    keys.push({ id: entry.id, publicKey: entry.publicKey, slot })
  }
  return keys
}

let testingKeys: readonly ReleaseKey[] | null = null
let loaded: readonly ReleaseKey[] | null = null

/**
 * The image's release keys, read once at start from `release-keys.json` and never from the environment; empty until
 * the project's keys exist. The test-only override (`setReleaseKeysForTesting`) wins while it is set.
 */
export function loadReleaseKeys(): readonly ReleaseKey[] {
  if (testingKeys) return testingKeys
  loaded ??= parseReleaseKeysFile(JSON.parse(readFileSync(releaseKeysFile(), 'utf8')))
  return loaded
}

/**
 * Puts a test release key list in place of the image's, or clears it with null. Test only: exported from
 * `@shadestack/core/testing` alone, so a production container has no way to add a key.
 */
export function setReleaseKeysForTesting(keys: readonly ReleaseKey[] | null): void {
  testingKeys = keys ? [...keys] : null
  loaded = null
}

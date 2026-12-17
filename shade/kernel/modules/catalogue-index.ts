import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as z from 'zod'
import { isVersionRange, satisfiesVersion } from './compat.ts'
import type { ReleaseKey } from './release-keys.ts'
import { keyFingerprintFull, packageHash, verifiedSigner, type TrustedModuleKey } from './signing.ts'

/*
 * The signed catalogue index and the signed revocation list (decision 0019 points 5, 6.4 and 6.5, batch RS6b): the
 * formats the release job writes and an instance checks, as canonical JSON signed by a release key of the image —
 * `kind` inside the signed bytes says what a file is (`package`, `flavour`, `sample`, `index`, `revocations`), so a
 * signed file of one kind is never read as another. Only release keys sign an index or a list; an operator's key
 * signs packages only.
 *
 * - The **index** (`index.json`, read from the catalogue — a folder in the image or, from RS6c, the address): per
 *   package its name, version, SHA-256, SHADE range and signer, per flavour its manifest (RS6c), with a sequence
 *   number and a date.
 * - The **revocation list** (`revocations.json`, read from the image at start and, from RS6e, from the catalogue once
 *   a day): revoked key ids with the full SHA-256 fingerprint of each revoked public key, and revoked package
 *   hashes, with its own sequence number. A list only adds: a lower sequence number is refused, and so is a newer
 *   list that leaves out an entry a stored one has. The backup key may revoke the main key; the main key can never
 *   revoke the backup. A new main key arrives only with a new image (`release-keys.json`).
 *
 * Pure formats and checks here; the stored list and its application at start are the module manager's
 * (`modules/packages/packages/server/revocations.ts`). Server only (node:crypto through `signing.ts`, and the image's file).
 */

/** The `kind` inside the signed bytes of every file the release job signs. */
export const SIGNED_KINDS = ['package', 'flavour', 'sample', 'index', 'revocations'] as const

/** The catalogue's index file, and the image's revocation list file, as the release job writes them. */
export const INDEX_FILE = 'index.json'
export const REVOCATIONS_FILE = 'revocations.json'

const KEY_ID = /^[a-z0-9][a-z0-9-]{0,39}$/
const SHA256 = /^[0-9a-f]{64}$/
const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const DATE = /^\d{4}-\d{2}-\d{2}$/

const Name = z.string().regex(NAME, 'Use lowercase letters, digits and dashes').min(2).max(40)
const Sha256 = z.string().regex(SHA256, 'SHA-256, 64 hex characters')
const DateText = z.string().regex(DATE, 'A date, YYYY-MM-DD').refine(value => !Number.isNaN(Date.parse(value)), 'A real date')
const Sequence = z.number().int().min(1)

const signature = z.looseObject({ key: z.string(), value: z.string() })

// ---------------------------------------------------------------- the index

/** One package in the index: what a fetched package of it is checked against. */
export interface CatalogueIndexEntry {
  name: string
  version: string
  /** SHA-256 (hex) of the package's canonical JSON, signature included: what a fetched package's hash is checked against. */
  sha256: string
  /** The SHADE versions the package works with (decision 0012): checked against the running SHADE with `compat.ts`. */
  shade: string
  /** The release key id the package is signed with. */
  signer: string
}

/** The signed index, verified: its sequence number and date, its packages, and who signed it. */
export interface CatalogueIndex {
  sequence: number
  date: string
  packages: CatalogueIndexEntry[]
  /** The flavours' manifests (RS6c): opaque here, the field is fixed now so the format doesn't change then. */
  flavours: unknown[]
  /** The release key id whose signature verified the list. */
  signedBy: string
}

const IndexPackage = z.object({
  name: Name,
  version: z.string().regex(VERSION, 'A version, 1.2.3'),
  sha256: Sha256,
  shade: z.string().refine(isVersionRange, 'A SHADE version range'),
  signer: z.string().regex(KEY_ID, 'A key id')
}).strict()

const IndexFile = z.object({
  kind: z.literal('index'),
  sequence: Sequence,
  date: DateText,
  packages: z.array(IndexPackage).max(1000),
  flavours: z.array(z.record(z.string(), z.unknown())).max(100).default([]),
  signature
}).strict()

/**
 * The index as a parsed file, verified: a release key of the image signed it (an operator's key is refused — only
 * release keys sign the index), and its entries are well-formed and listed once per name and version. Throws an Error
 * saying which check failed: a forged or altered index is refused, never read.
 */
export function verifyCatalogueIndex(json: unknown, releaseKeys: readonly ReleaseKey[]): CatalogueIndex {
  const parsed = IndexFile.safeParse(json)
  if (!parsed.success) throw new Error(`The catalogue index is not valid: ${parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`)
  const file = parsed.data
  const signer = verifiedSigner(file as unknown as Record<string, unknown>, releaseSignersOf(releaseKeys))
  if (!signer) throw new Error('The catalogue index is refused: it is not signed by a release key of this image')
  for (const entry of file.packages) {
    if (!releaseKeys.some(key => key.id === entry.signer)) throw new Error(`The catalogue index names "${entry.signer}" as a signer, which is no release key of this image`)
  }
  const seen = new Set<string>()
  for (const entry of file.packages) {
    const at = `${entry.name}@${entry.version}`
    if (seen.has(at)) throw new Error(`The catalogue index lists ${at} twice`)
    seen.add(at)
  }
  return { sequence: file.sequence, date: file.date, packages: file.packages, flavours: file.flavours, signedBy: signer }
}

/** The index's entry for a package, by name and version (any version of the name when `version` is left out). */
export function indexEntryOf(index: CatalogueIndex, name: string, version?: string): CatalogueIndexEntry | undefined {
  return index.packages.find(entry => entry.name === name && (version === undefined || entry.version === version))
}

/**
 * Checks a fetched package against its index entry (decision 0019 point 5): the package's hash against the index,
 * its own signature against the entry's signer (a release key), its name and version against the entry, and its
 * SHADE range — the file's own and the index's — against the running SHADE (`compat.ts`). `{ problem }` says which
 * check failed; the flavour's version range is checked when the flavour's list is read (RS6c).
 */
export function checkIndexedPackage(file: Readonly<Record<string, unknown>>, entry: CatalogueIndexEntry, shadeVersion: string, releaseKeys: readonly ReleaseKey[]): { ok: true, signer: string } | { problem: string } {
  if (file.kind !== 'package') return { problem: 'it is not a package (its signed bytes say another kind)' }
  if (file.name !== entry.name || file.version !== entry.version) return { problem: `it names ${String(file.name)}@${String(file.version)}, the index lists ${entry.name}@${entry.version}` }
  const hash = packageHash(file)
  if (hash !== entry.sha256) return { problem: `its hash ${hash} is not the index's ${entry.sha256}: the package differs from the one the index signed` }
  const signer = verifiedSigner(file, releaseSignersOf(releaseKeys))
  if (!signer) return { problem: 'its own signature is not by a release key of this image' }
  if (signer !== entry.signer) return { problem: `it is signed by "${signer}", the index lists "${entry.signer}"` }
  const shade = typeof file.shade === 'string' ? file.shade : ''
  if (!satisfiesVersion(shadeVersion, shade)) return { problem: `it works with SHADE ${shade}, this is SHADE ${shadeVersion}` }
  if (!satisfiesVersion(shadeVersion, entry.shade)) return { problem: `the index's SHADE range ${entry.shade} does not cover SHADE ${shadeVersion}` }
  return { ok: true, signer }
}

// ---------------------------------------------------------------- the revocation list

/** A revoked key: its id (what the screens say) and the full SHA-256 fingerprint of its raw public key (what binds it). */
export interface RevokedKey {
  id: string
  /** Full SHA-256 (64 hex) of the raw public key's bytes. */
  fingerprint: string
}

/** The signed revocation list, verified. */
export interface RevocationList {
  sequence: number
  date: string
  keys: RevokedKey[]
  /** Revoked package hashes: SHA-256 (hex) of the package's canonical JSON. */
  packages: string[]
  /** The release key id whose signature verified the list. */
  signedBy: string
}

/**
 * The revocations in force: the highest list sequence applied, the revoked keys by fingerprint, the revoked package
 * hashes. Built from the stored rows (`module_revocations`) and the image's list at start; a list only adds to it.
 */
export interface RevocationState {
  sequence: number
  keys: ReadonlyMap<string, string>
  packages: ReadonlySet<string>
}

/** No revocations: the state before any list is applied (the shipped image's list is null until the keys exist). */
export function emptyRevocationState(): RevocationState {
  return { sequence: 0, keys: new Map(), packages: new Set() }
}

/** The state of stored rows: each entry at the sequence it arrived in, the highest of them the state's sequence. */
export function revocationStateOf(rows: readonly { kind: 'key' | 'package', value: string, keyId: string | null, sequence: number }[]): RevocationState {
  const keys = new Map<string, string>()
  const packages = new Set<string>()
  let sequence = 0
  for (const row of rows) {
    if (row.kind === 'key') keys.set(row.value, row.keyId ?? row.value)
    else packages.add(row.value)
    sequence = Math.max(sequence, row.sequence)
  }
  return { sequence, keys, packages }
}

/** The state as `trustOf` and the checks read it: revoked key fingerprints and package hashes. */
export function revocationsOf(state: RevocationState): { keys: string[], packages: string[] } {
  return { keys: [...state.keys.keys()], packages: [...state.packages] }
}

/** Whether a raw public key (base64) is revoked in the state. */
export function isKeyRevoked(state: RevocationState, publicKey: string): boolean {
  return state.keys.has(keyFingerprintFull(publicKey))
}

/** Whether a package file is revoked in the state (its hash is on a list). */
export function isPackageRevoked(state: RevocationState, file: Readonly<Record<string, unknown>>): boolean {
  return state.packages.has(packageHash(file))
}

const RevokedKeyEntry = z.object({ id: z.string().regex(KEY_ID, 'A key id'), fingerprint: Sha256 }).strict()

const RevocationListFile = z.object({
  kind: z.literal('revocations'),
  sequence: Sequence,
  date: DateText,
  keys: z.array(RevokedKeyEntry).max(100),
  packages: z.array(Sha256).max(1000),
  signature
}).strict()

/** The release keys as signers, the shape `verifiedSigner` reads. */
const releaseSignersOf = (releaseKeys: readonly ReleaseKey[]): TrustedModuleKey[] => releaseKeys.map(key => ({ name: key.id, publicKey: key.publicKey }))

/**
 * The revocation list as a parsed file, verified (decision 0019 points 6.4 and 6.5): a release key of the image
 * signed it (an operator's key is refused), the signer is a key of this image, a list signed by the `main` key
 * never revokes the `backup` key (the backup may revoke the main; a new main key arrives only with a new image), and
 * its entries are well-formed and listed once. Throws an Error saying which check failed.
 */
export function verifyRevocationList(json: unknown, releaseKeys: readonly ReleaseKey[]): RevocationList {
  const parsed = RevocationListFile.safeParse(json)
  if (!parsed.success) throw new Error(`The revocation list is not valid: ${parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`)
  const file = parsed.data
  const signedBy = verifiedSigner(file as unknown as Record<string, unknown>, releaseSignersOf(releaseKeys))
  if (!signedBy) throw new Error('The revocation list is refused: it is not signed by a release key of this image')
  const signer = releaseKeys.find(key => key.id === signedBy)
  if (!signer) throw new Error(`The revocation list is refused: it is signed by "${signedBy}", which is no release key of this image`)
  const seenKeys = new Set<string>()
  for (const entry of file.keys) {
    if (seenKeys.has(entry.fingerprint)) throw new Error(`The revocation list names the key ${entry.fingerprint} twice`)
    seenKeys.add(entry.fingerprint)
  }
  if (new Set(file.packages).size !== file.packages.length) throw new Error('The revocation list names a package hash twice')
  // The main key can never revoke the backup: a list signed by a `main` slot key that names a `backup` slot key (by
  // fingerprint, or by id, which a `backup` id always is) is refused, whoever wrote it.
  if (signer.slot === 'main') {
    const backup = releaseKeys.filter(key => key.slot === 'backup')
    for (const entry of file.keys) {
      if (backup.some(key => keyFingerprintFull(key.publicKey) === entry.fingerprint || key.id === entry.id)) {
        throw new Error(`The revocation list is refused: the main key ("${signer.id}") can never revoke the backup key ("${entry.id}")`)
      }
    }
  }
  return { sequence: file.sequence, date: file.date, keys: file.keys, packages: file.packages, signedBy }
}

/**
 * Applies a verified list to the state (decision 0019 point 6.4: a list only adds). A list whose sequence is not
 * higher than the state's is refused — it changes nothing. A newer list that leaves out an entry the state has is
 * refused (thrown): entries are never taken back. The signer itself must not be revoked already. Returns the new
 * state and the entries the list added (to store, adds only).
 */
export function applyRevocationList(state: RevocationState, list: RevocationList, releaseKeys: readonly ReleaseKey[]): { state: RevocationState, added: { kind: 'key' | 'package', value: string, keyId: string | null, sequence: number }[] } {
  const signer = releaseKeys.find(key => key.id === list.signedBy)
  if (!signer) throw new Error(`The revocation list is refused: it is signed by "${list.signedBy}", which is no release key of this image`)
  if (state.keys.has(keyFingerprintFull(signer.publicKey))) throw new Error(`The revocation list is refused: its signer "${signer.id}" is revoked already (the release key leaked; only the backup signs now)`)
  if (list.sequence <= state.sequence) return { state, added: [] }
  for (const fingerprint of state.keys.keys()) if (!list.keys.some(entry => entry.fingerprint === fingerprint)) throw new Error(`The revocation list ${list.sequence} leaves out a revoked key the state has: a list only adds, none is taken back`)
  for (const hash of state.packages) if (!list.packages.includes(hash)) throw new Error(`The revocation list ${list.sequence} leaves out a revoked package hash the state has: a list only adds, none is taken back`)
  const keys = new Map(state.keys)
  const packages = new Set(state.packages)
  const added: { kind: 'key' | 'package', value: string, keyId: string | null, sequence: number }[] = []
  for (const entry of list.keys) {
    if (!keys.has(entry.fingerprint)) {
      keys.set(entry.fingerprint, entry.id)
      added.push({ kind: 'key', value: entry.fingerprint, keyId: entry.id, sequence: list.sequence })
    }
  }
  for (const hash of list.packages) {
    if (!packages.has(hash)) {
      packages.add(hash)
      added.push({ kind: 'package', value: hash, keyId: null, sequence: list.sequence })
    }
  }
  return { state: { sequence: list.sequence, keys, packages }, added }
}

// ---------------------------------------------------------------- the image's list

/** Where the image's `revocations.json` is: beside this module, or one folder up (the built server's chunks). */
function revocationsFile(): string {
  for (const url of [new URL('./revocations.json', import.meta.url), new URL('../revocations.json', import.meta.url)]) {
    const path = fileURLToPath(url)
    if (existsSync(path)) return path
  }
  throw new Error(`The image's revocations.json is missing beside ${fileURLToPath(import.meta.url)}: a SHADE image carries it (null until the release job writes the first list)`)
}

/**
 * The image's `revocations.json`, parsed: null while the image carries none (the shipped file, until the project's
 * keys exist and the release job signs the first list), else the verified list. A file that is not one is an
 * error: a broken image file stops the start instead of running with no revocations by accident.
 */
export function parseImageRevocationsFile(json: unknown, releaseKeys: readonly ReleaseKey[]): RevocationList | null {
  if (json === null) return null
  return verifyRevocationList(json, releaseKeys)
}

let testingList: { set: true, json: unknown } | null = null
let loaded: RevocationList | null | undefined

/**
 * The image's revocation list, read once at start from `revocations.json` beside this module (never from the
 * environment), verified against the image's release keys; null while the file is null. The test-only override
 * (`setImageRevocationsForTesting`) wins while it is set.
 */
export function loadImageRevocations(releaseKeys: readonly ReleaseKey[]): RevocationList | null {
  if (testingList) return parseImageRevocationsFile(testingList.json, releaseKeys)
  loaded ??= parseImageRevocationsFile(JSON.parse(readFileSync(revocationsFile(), 'utf8')), releaseKeys)
  return loaded
}

/**
 * Puts a test revocation list in place of the image's (raw JSON, or null for none), or clears it with no argument.
 * Test only: exported from `@shadestack/core/testing` alone, so a production container has no way to add a list.
 */
export function setImageRevocationsForTesting(json?: unknown): void {
  testingList = json === undefined ? null : { set: true, json }
  loaded = undefined
}

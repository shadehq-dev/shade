import * as z from 'zod'

import { satisfiesVersion } from './compat.ts'
import { orderByRequirements } from './requires.ts'
import type { CatalogueIndex, CatalogueIndexEntry } from './catalogue-index.ts'
import type { ReleaseKey } from './release-keys.ts'
import { verifiedSigner, type TrustedModuleKey } from './signing.ts'

/*
 * The signed, resolved flavour list (decision 0019 point 15.7, batch RS6c): the release job resolves each flavour's
 * manifest (in the signed index, `catalogue-index.ts`) with the module resolver (`requires.ts`) into one list — every
 * module in the closure, each installed one at its exact version with its hash, in install order — and signs it with
 * a release key as a `kind: 'flavour'` file. The instance checks the list's signature, and checks it again at install:
 * the closure against the manifest, the versions and hashes against the index; it fetches nothing the list doesn't
 * name. Pure formats and checks here; the fetch and the pipeline are the module manager's
 * (`modules/packages/packages/server/flavour.ts`). Server only (node:crypto through `signing.ts`).
 */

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

/** One module in the resolved list: a built-in one (name only), or an installed one at its exact version and hash. */
export interface FlavourListModule {
  name: string
  /** An installed (package) module's exact version; absent for a built-in one. */
  version?: string
  /** An installed module's SHA-256 (hex) of its package's canonical JSON, as the index lists it; absent for a built-in one. */
  sha256?: string
  /** The other modules of the list this one builds on, by name; each listed before this one (install order). */
  requires?: string[]
}

const ListModule = z.object({
  name: Name,
  version: z.string().regex(VERSION, 'A version, 1.2.3').optional(),
  sha256: Sha256.optional(),
  requires: z.array(Name).max(100).optional()
}).strict().refine(entry => (entry.version === undefined) === (entry.sha256 === undefined), { message: 'A package module names its version and hash together; a built-in one neither', params: { key: 'packages.errors.flavourEntry' } })

/** The signed flavour list, verified. */
export interface FlavourList {
  /** The flavour's id, as its manifest in the index names it. */
  id: string
  sequence: number
  date: string
  /** Every module in the flavour's closure, in install order: each after the ones it requires. */
  modules: FlavourListModule[]
  /** The release key id whose signature verified the list. */
  signedBy: string
}

const FlavourListFile = z.object({
  kind: z.literal('flavour'),
  id: z.string().regex(KEY_ID, 'A key id').max(40),
  sequence: Sequence,
  date: DateText,
  modules: z.array(ListModule).max(100),
  signature
}).strict()

/** The release keys as signers, the shape `verifiedSigner` reads. */
const releaseSignersOf = (releaseKeys: readonly ReleaseKey[]): TrustedModuleKey[] => releaseKeys.map(key => ({ name: key.id, publicKey: key.publicKey }))

/**
 * The flavour list as a parsed file, verified: a release key of the image signed it (an operator's key is refused —
 * only release keys sign a flavour list, as the index), and its modules are well-formed and listed once per name.
 * Throws an Error saying which check failed: a forged or altered list is refused, never read.
 */
export function verifyFlavourList(json: unknown, releaseKeys: readonly ReleaseKey[]): FlavourList {
  const parsed = FlavourListFile.safeParse(json)
  if (!parsed.success) throw new Error(`The flavour list is not valid: ${parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`)
  const file = parsed.data
  const signer = verifiedSigner(file as unknown as Record<string, unknown>, releaseSignersOf(releaseKeys))
  if (!signer) throw new Error('The flavour list is refused: it is not signed by a release key of this image')
  const seen = new Set<string>()
  for (const entry of file.modules) {
    if (seen.has(entry.name)) throw new Error(`The flavour list names the module "${entry.name}" twice`)
    seen.add(entry.name)
  }
  return { id: file.id, sequence: file.sequence, date: file.date, modules: file.modules.map(entry => ({ ...entry })), signedBy: signer }
}

/** The manifest a flavour's list is resolved from, as the checks need it: the roots and their ranges. */
export interface FlavourManifestLike {
  id: string
  /** Built-in modules the flavour switches on. */
  modules: readonly string[]
  /** The official packages the flavour installs, with version ranges. */
  packages: readonly { name: string, range: string }[]
}

/** The flavour's resolved plan, when the list checks out: the packages in install order with their index entries, and the built-ins. */
export interface FlavourPlan {
  packages: { module: FlavourListModule, entry: CatalogueIndexEntry }[]
  builtins: string[]
}

/**
 * Checks a verified flavour list at install, before anything is fetched: the closure against the manifest (the list
 * is exactly the closure of the manifest's packages and built-in modules, in an order the resolver gives), the
 * versions against the index (each package at its exact version, its hash the index's), the ranges of the manifest's
 * own packages, and the built-ins known. `{ problem }` says which check failed; the fetched packages are checked
 * against the index again when they arrive (`checkIndexedPackage`, `catalogue-index.ts`).
 */
export function checkFlavourList(list: FlavourList, manifest: FlavourManifestLike, index: CatalogueIndex, knownBuiltins: readonly string[]): { ok: true, plan: FlavourPlan } | { problem: string } {
  if (list.id !== manifest.id) return { problem: `the list is for the flavour "${list.id}", the index's manifest says "${manifest.id}"` }
  const byName = new Map(list.modules.map(entry => [entry.name, entry]))
  // Install order: every module after the ones it requires, and the resolver's order over the list's own graph the
  // list's order (a list the resolver would order differently is refused).
  for (const [at, entry] of list.modules.entries()) {
    for (const required of entry.requires ?? []) {
      const before = list.modules.findIndex(other => other.name === required)
      if (before < 0) return { problem: `the module "${entry.name}" requires "${required}", which the list does not name` }
      if (before >= at) return { problem: `the list orders "${required}" after "${entry.name}", which requires it` }
    }
  }
  // The resolver's order over the list's own graph must be the list's order (a list the resolver would order
  // differently is refused).
  const ordered = orderByRequirements(list.modules.map(entry => ({ name: entry.name, version: entry.version ?? '0.0.0', requires: Object.fromEntries((entry.requires ?? []).map(name => [name, '*'])) }))).map(entry => entry.name)
  if (ordered.join(' ') !== list.modules.map(entry => entry.name).join(' ')) {
    return { problem: 'the list is not in the order the module resolver gives: each module after the ones it requires' }
  }
  // The closure: exactly the manifest's packages and built-in modules, and everything reachable from them.
  const roots = [...manifest.modules, ...manifest.packages.map(pkg => pkg.name)]
  for (const root of roots) if (!byName.has(root)) return { problem: `the flavour's manifest names "${root}", which the list does not hold` }
  const reachable = new Set<string>()
  const visit = (name: string) => {
    if (reachable.has(name)) return
    reachable.add(name)
    for (const required of byName.get(name)?.requires ?? []) visit(required)
  }
  for (const root of roots) visit(root)
  for (const entry of list.modules) if (!reachable.has(entry.name)) return { problem: `the list holds "${entry.name}", which nothing in the flavour requires` }
  // Each entry: a built-in the instance knows, or a package the index lists at that exact version with that hash.
  const packages: { module: FlavourListModule, entry: CatalogueIndexEntry }[] = []
  const builtins: string[] = []
  for (const entry of list.modules) {
    if (entry.version === undefined) {
      if (!knownBuiltins.includes(entry.name)) return { problem: `"${entry.name}" is no built-in module of this SHADE` }
      builtins.push(entry.name)
      continue
    }
    const indexEntry = index.packages.find(candidate => candidate.name === entry.name && candidate.version === entry.version)
    if (!indexEntry) return { problem: `the index holds no ${entry.name}@${entry.version}` }
    if (indexEntry.sha256 !== entry.sha256) return { problem: `the list's hash of ${entry.name}@${entry.version} is not the index's` }
    const root = manifest.packages.find(pkg => pkg.name === entry.name)
    if (root && !satisfiesVersion(entry.version, root.range)) return { problem: `${entry.name}@${entry.version} is outside the flavour's range ${root.range}` }
    packages.push({ module: entry, entry: indexEntry })
  }
  return { ok: true, plan: { packages, builtins } }
}

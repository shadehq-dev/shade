import type { ReleaseKey } from './release-keys.ts'
import { keyFingerprintFull, packageHash, unpackedContent, verifiedSigner } from './signing.ts'

/*
 * Whether a module is trusted or untrusted (decision 0011): SHADE decides it from the package and the instance's
 * state (the keys in the environment, the release keys in the image, the approvals table), never from anything a
 * module writes. A sandbox package (format 1) is always untrusted; a server package (format 2) is trusted,
 * official, signed or approved, or doesn't run.
 *
 * The module manager decides with `trustOf` at install and at every start (`checkedPackage`, `modulePackagesForStart`,
 * which passes `module_approvals` and `SHADE_PACKAGE_APPROVAL`), and the API for development folders.
 * The types are browser-safe (`import type`); the functions run on the server only (`signing.ts` uses node:crypto).
 */

/** A module's trust level (decision 0011). */
export type ModuleTrustLevel = 'trusted' | 'untrusted'

/**
 * How a module got its trust level:
 * - `official`: a server package signed by a release key the image carries (decision 0019 point 6.1); "official"
 *   names the signer, never a kind of trust — the module is trusted like any signed one, with no approval;
 * - `signature`: a server package signed by a key the operator lists (`SHADE_TRUSTED_MODULE_KEYS`);
 * - `approval`: a server package an admin approved (`SHADE_PACKAGE_APPROVAL`), for exactly this hash;
 * - `development`: a development folder (`SHADE_DEV_MODULES`), never in production;
 * - `sandbox`: a sandbox package, always, whoever signed it.
 */
export type ModuleTrust
  = | { level: 'trusted', by: 'official', key: string }
    | { level: 'trusted', by: 'signature', key: string }
    | { level: 'trusted', by: 'approval', approvalId: string, hash: string, approvedBy: string | null, approvedAt: string }
    | { level: 'trusted', by: 'development', folder: string }
    | { level: 'untrusted', by: 'sandbox', signedBy: string | null }

/** Manifest and package keys that claim trust: refused as unknown, belt-and-braces beside the strict schemas. */
export const TRUST_CLAIM_KEYS = ['trust', 'trusted', 'approval'] as const

/** An approval as `trustOf` reads it (a row of `module_approvals`). */
export interface TrustApproval {
  id: string
  name: string
  hash: string
  approvedBy: string | null
  approvedAt: string
  revokedAt: string | null
}

/** Everything `trustOf` may read: the package and the instance's state, nothing else. */
export interface TrustInput {
  /** The package's format: 1 is a sandbox package, 2 a server package. */
  format: 1 | 2
  /** The whole package file, as installed (its signature and SHA-256 of its canonical JSON decide). */
  file: Readonly<Record<string, unknown>>
  /** `SHADE_TRUSTED_MODULE_KEYS`, parsed. */
  trustedKeys: readonly { name: string, publicKey: string }[]
  /** The release keys of the image (`release-keys.json`, read at start, never from the environment). */
  releaseKeys: readonly ReleaseKey[]
  /**
   * The revocations in force (decision 0019 points 6.4 and 6.5, batch RS6b): revoked key fingerprints (full SHA-256 of
   * the raw public key) and revoked package hashes, from the image's list and `module_revocations`. A revoked key
   * signs nothing here, as a key taken out of the lists is today, and a revoked hash is left out whatever signs it.
   */
  revocations?: { keys: readonly string[], packages: readonly string[] }
  /** The approvals of `module_approvals`, revoked ones included. */
  approvals: readonly TrustApproval[]
  /** `SHADE_PACKAGE_APPROVAL`. */
  approvalsOn: boolean
  /** The development folder the module was loaded from (`SHADE_DEV_MODULES`), or null; never set in production. */
  devFolder: string | null
}

/**
 * A package's trust, from the package and the instance's state only; null when a server package is neither signed
 * nor approved, so it is left out at start. Pure: never cached in the manifest, never sent to the module, never read
 * from `ctx`.
 */
export function trustOf(input: TrustInput): ModuleTrust | null {
  const { format, file, trustedKeys, releaseKeys, approvals, approvalsOn, devFolder } = input
  // A revoked package hash is left out whatever signs it; a revoked key signs nothing here, as a key taken out of
  // the lists is today (decision 0019 point 6.4, batch RS6b).
  const revokedKeys = new Set(input.revocations?.keys ?? [])
  const trusted = trustedKeys.filter(key => !revokedKeys.has(keyFingerprintFull(key.publicKey)))
  const release = releaseKeys.filter(key => !revokedKeys.has(keyFingerprintFull(key.publicKey)))
  if (input.revocations?.packages.includes(packageHash(file))) return null
  const releaseSigners = release.map(key => ({ name: key.id, publicKey: key.publicKey }))
  // A signature says who made a sandbox package, never what it may do (decision 0011 point 7): a release key names
  // its maker like an operator's key does, and such a sandbox package installs even while untrusted modules are
  // not allowed.
  if (format === 1) return { level: 'untrusted', by: 'sandbox', signedBy: verifiedSigner(file, trusted) ?? verifiedSigner(file, releaseSigners) }
  // Set only outside production (`devModulesRefusal`): the module runs from its own folder, not from a package.
  if (devFolder !== null) return { level: 'trusted', by: 'development', folder: devFolder }
  // A server package's file that says it is something else is no server package.
  if (file.format !== 2) return null
  // Fields inside a packed envelope's compressed blob: read them from the unpacked content.
  const content = unpackedContent(file) ?? file
  const signer = verifiedSigner(file, trusted)
  if (signer) return { level: 'trusted', by: 'signature', key: signer }
  // A release key signs the project's own server packages only when the signed bytes say so (`kind: "package"`,
  // which the release job puts inside them): a signed preset, sample or index is never an official server package.
  // A revoked release key signs nothing here (filtered above, batch RS6b).
  if (content.kind === 'package') {
    const official = verifiedSigner(file, releaseSigners)
    if (official) return { level: 'trusted', by: 'official', key: official }
  }
  if (approvalsOn) {
    // An approval is for exactly this file: one changed byte is another hash.
    const hash = packageHash(file)
    const approval = approvals.find(candidate => candidate.revokedAt === null && candidate.hash === hash && candidate.name === content.name)
    if (approval) return { level: 'trusted', by: 'approval', approvalId: approval.id, hash, approvedBy: approval.approvedBy, approvedAt: approval.approvedAt }
  }
  return null
}

/** The keys of a manifest or package that claim trust (`TRUST_CLAIM_KEYS`), each as a problem. */
export function trustClaimProblems(manifest: object): string[] {
  return TRUST_CLAIM_KEYS.filter(key => Object.hasOwn(manifest, key))
    .map(key => `"${key}" is not allowed: SHADE decides whether a module is trusted, never the module`)
}

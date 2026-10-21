import { packageHash, verifiedSigner } from './signing'

/*
 * Whether a plugin is trusted or untrusted (decision 0007): SHADE decides it from the package and the instance's
 * state (the keys in the environment, the approvals table), never from anything a plugin writes. A sandbox package
 * (format 1) is always untrusted; a server package (format 2) is trusted, signed or approved, or doesn't run.
 *
 * The plugin manager decides with `trustOf` at install and at every start (`checkedPackage`, `pluginPackagesForStart`),
 * and the API for development folders. Approvals are read here already, but nothing passes any until the approval flow
 * is built (plugin platform design §7.1, pull request 11): `approvalsOn` is false everywhere until then.
 * The types are browser-safe (`import type`); the functions run on the server only (`signing.ts` uses node:crypto).
 */

/** A plugin's trust level (decision 0007). */
export type PluginTrustLevel = 'trusted' | 'untrusted'

/**
 * How a plugin got its trust level:
 * - `signature`: a server package signed by a key the operator lists (`SHADE_TRUSTED_PLUGIN_KEYS`);
 * - `approval`: a server package an admin approved (`SHADE_PLUGIN_APPROVAL`), for exactly this hash;
 * - `development`: a development folder (`SHADE_DEV_PLUGINS`), never in production;
 * - `sandbox`: a sandbox package, always, whoever signed it.
 */
export type PluginTrust
  = | { level: 'trusted', by: 'signature', key: string }
    | { level: 'trusted', by: 'approval', approvalId: string, hash: string, approvedBy: string | null, approvedAt: string }
    | { level: 'trusted', by: 'development', folder: string }
    | { level: 'untrusted', by: 'sandbox', signedBy: string | null }

/** Manifest and package keys that claim trust: refused as unknown, belt-and-braces beside the strict schemas. */
export const TRUST_CLAIM_KEYS = ['trust', 'trusted', 'approval'] as const

/** An approval as `trustOf` reads it (a row of `plugin_approvals`). */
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
  /** `SHADE_TRUSTED_PLUGIN_KEYS`, parsed. */
  trustedKeys: readonly { name: string, publicKey: string }[]
  /** The approvals of `plugin_approvals`, revoked ones included. */
  approvals: readonly TrustApproval[]
  /** `SHADE_PLUGIN_APPROVAL`. */
  approvalsOn: boolean
  /** The development folder the plugin was loaded from (`SHADE_DEV_PLUGINS`), or null; never set in production. */
  devFolder: string | null
}

/**
 * A package's trust, from the package and the instance's state only; null when a server package is neither signed
 * nor approved, so it is left out at start. Pure: never cached in the manifest, never sent to the plugin, never read
 * from `ctx`.
 */
export function trustOf(input: TrustInput): PluginTrust | null {
  const { format, file, trustedKeys, approvals, approvalsOn, devFolder } = input
  // A signature says who made a sandbox package, never what it may do (decision 0007 point 7).
  if (format === 1) return { level: 'untrusted', by: 'sandbox', signedBy: verifiedSigner(file, trustedKeys) }
  // Set only outside production (`devPluginsRefusal`): the plugin runs from its own folder, not from a package.
  if (devFolder !== null) return { level: 'trusted', by: 'development', folder: devFolder }
  // A server package's file that says it is something else is no server package.
  if (file.format !== 2) return null
  const signer = verifiedSigner(file, trustedKeys)
  if (signer) return { level: 'trusted', by: 'signature', key: signer }
  if (approvalsOn) {
    // An approval is for exactly this file: one changed byte is another hash.
    const hash = packageHash(file)
    const approval = approvals.find(candidate => candidate.revokedAt === null && candidate.hash === hash && candidate.name === file.name)
    if (approval) return { level: 'trusted', by: 'approval', approvalId: approval.id, hash, approvedBy: approval.approvedBy, approvedAt: approval.approvedAt }
  }
  return null
}

/** The keys of a manifest or package that claim trust (`TRUST_CLAIM_KEYS`), each as a problem. */
export function trustClaimProblems(manifest: Readonly<Record<string, unknown>>): string[] {
  return TRUST_CLAIM_KEYS.filter(key => Object.hasOwn(manifest, key))
    .map(key => `"${key}" is not allowed: SHADE decides whether a plugin is trusted, never the plugin`)
}

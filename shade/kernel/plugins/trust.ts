/*
 * Whether a plugin is trusted or untrusted (decision 0007): SHADE decides it from the package and the instance's
 * state (the keys in the environment, the approvals table), never from anything a plugin writes. A sandbox package
 * (format 1) is always untrusted; a server package (format 2) is trusted, signed or approved, or doesn't run.
 *
 * Scaffold (plugin platform, Phase 3): the types and signatures. Nothing calls `trustOf` yet: the plugin manager still
 * decides with `checkedPackage` and `pluginPackagesForStart`. Browser-safe types; worked out on the server only.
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
  void input
  // TODO(Dimitri): A sandbox package is always untrusted. A server package: trusted key signature, else an approved
  // unrevoked hash when `approvalsOn`, else null (left out). Development only from `devFolder`. Never read the manifest
  // (plugin platform design §2.1, §2.2).
  throw new Error('Not built yet: trustOf')
}

/** The keys of a manifest or package that claim trust (`TRUST_CLAIM_KEYS`), each as a problem. */
export function trustClaimProblems(manifest: Readonly<Record<string, unknown>>): string[] {
  void manifest
  // TODO(Dimitri): Refuse `trust`, `trusted` and `approval` keys at the top level (belt-and-braces beside the strict
  // schemas) (plugin platform design §2.1 rule 4).
  throw new Error('Not built yet: trustClaimProblems')
}

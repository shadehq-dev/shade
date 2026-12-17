import * as z from 'zod'
import type { ModuleTrustLevel } from '../../../../kernel/modules/trust.ts'
import { PackageConsentInput } from './capabilities.ts'

/*
 * Trust as the admin sees it (decision 0011): the instance's trust card (`GET /api/packages/trust`), each module's badge
 * (`ModuleInfo.trust`), and the approval flow's checks and inputs (decision 0011 point 6; module platform design §2.3).
 * Browser-safe.
 */

/** An approved package as the trust card's technical details and the approval panel list it. */
export interface ApprovedPackageView {
  /** The approval's id (`DELETE /api/packages/approvals/:id` revokes it). */
  id: string
  name: string
  version: string
  /** SHA-256 of the package's canonical JSON: the approval is for exactly this file. */
  hash: string
  /** The approver's name, or null when their account was deleted since. */
  approvedBy: string | null
  approvedAt: string
}

/** The instance's trust (`GET /api/packages/trust`, `InstanceTrustCard`). */
export interface TrustInfo {
  /** `SHADE_TRUSTED_MODULE_KEYS`: each key's name and the first 8 characters of its SHA-256. */
  keys: { name: string, fingerprint: string }[]
  /** `SHADE_PACKAGE_APPROVAL`. */
  approvalsOn: boolean
  /**
   * The installed packages an admin approved, with their hashes, while approvals are on; none while they are off
   * (approvals are then ignored at start).
   */
  approved: ApprovedPackageView[]
  /** Whether untrusted modules may be installed (today's "Allow untrusted modules" switch). */
  untrustedAllowed: boolean
  /** Whether development folders are loaded (`SHADE_DEV_MODULES`). */
  development: boolean
  counts: { trusted: number, untrusted: number }
}

/** One module's trust badge (`ModuleTrustBadge`), from what SHADE worked out (`trustOf`); never a folder's path. */
export type ModuleTrustView
  /** A release key of the image signed it (decision 0019 point 6.1): `key` is the release key's id. */
  = | { level: 'trusted', by: 'official', key: string }
    | { level: 'trusted', by: 'signature', signedBy: string }
    /** `approvedBy`: the approver's name, or null when their account was deleted since. */
    | { level: 'trusted', by: 'approval', approvedBy: string | null, approvedAt: string, hash: string }
    | { level: 'trusted', by: 'development' }
    | { level: 'untrusted', by: 'sandbox', signedBy: string | null }

/**
 * A known vulnerability on the advisory list shipped inside each SHADE release (decisions 0011 point 6, 0018): the
 * npm package and the versions it affects, as a range (`<4.17.21`).
 */
interface Advisory {
  /** The npm package's name. */
  package: string
  /** The affected versions (the ranges `satisfiesVersion` reads). */
  versions: string
  /** The advisory's id (GHSA). */
  id: string
  summary: string
}

/** The advisory list shipped inside a SHADE release: no outside call is ever made for it. */
export interface AdvisoryList {
  /** The day it was last brought up to date (YYYY-MM-DD): the screen says "as of <date>". */
  asOf: string
  advisories: Advisory[]
}

/**
 * One thing the checks found that the admin acknowledges before approving, each ticked:
 * - `import`: a risky `node:` built-in it imports (`subject`: the module);
 * - `advisory`: a bundled dependency on the advisory list (`subject`: `name@version`, `detail`: the advisory's id);
 * - `bundled-unknown`: the package doesn't list what it bundles, so the vulnerability check can't say anything;
 * - `host`: a host in an `https?://` literal that its `network` capability doesn't declare;
 * - `test-entry`: an import of the SDK's testing entries;
 * - `environment`: `process.env` read in its code, dependencies included (`subject`: how many times);
 * - `fetch`: the global `fetch` called in its code, dependencies included, past `moduleFetch`'s rules (`subject`: how many times);
 * - `stylesheet`: its admin stylesheet has rules outside the module's own markup.
 */
export interface ApprovalFinding {
  /** Unique per package, `<kind>:<subject>` (`<kind>:<subject>:<detail>` for an advisory): what `acknowledged` lists. */
  id: string
  kind: 'import' | 'advisory' | 'bundled-unknown' | 'host' | 'test-entry' | 'environment' | 'fetch' | 'stylesheet'
  subject: string
  detail?: string
}

/**
 * The approval flow's checks of a server package, worked out from the package alone (decision 0011 point 6; module
 * platform design §2.3 step 2): information, not a gate. Nothing in the package runs to work them out.
 */
export interface ApprovalChecks {
  /** The modules it imports (shared modules and `node:` built-ins); risky built-ins flagged. */
  imports: { module: string, risky: boolean }[]
  /**
   * What its declaration says it does: each capability with its need and lines, the actions its own actor may perform
   * and where it shows in the admin. The code is held to it at every start (`unlistedCapabilities`,
   * `unlistedAdminPlaces`): a package whose code does more is left out with reason `capabilities`. Comparing before
   * that would mean reading the manifest, which runs the code, and nothing runs before it is approved.
   */
  declared: { capabilities: { name: string, need: 'required' | 'optional', lines: string[] }[], uses: string[], adminPlaces: string[] }
  /**
   * Its bundled dependencies (`name@version`) on the shipped advisory list, as of the list's date; null when the
   * package lists no `bundled` (unknown).
   */
  vulnerable: { advisories: (Advisory & { bundled: string })[], asOf: string, bundled: number } | null
  /** Hosts the `network` capability declares, and hosts found in `https?://` literals that it doesn't. */
  hosts: { declared: string[], undeclared: string[] }
  /** Imports of the SDK's testing entries. */
  testEntries: string[]
  /** `process.env` reads anywhere in `module.mjs`, dependencies included. */
  environmentReads: number
  /** Whether its admin stylesheet keeps to the module's own markup; null without a stylesheet. */
  stylesheetScoped: boolean | null
  /** Everything above that the admin acknowledges, one by one. */
  findings: ApprovalFinding[]
}

/** A server package waiting for approval (`module_package_pending`), as the approval panel lists it. */
export interface PendingApproval {
  name: string
  version: string
  description: string
  hash: string
  /** The uploader's name, or null when their account was deleted since. */
  uploadedBy: string | null
  uploadedAt: string
  /** How many findings its checks have. */
  findings: number
}

/** The second factors a team member has set up: approving needs one of them besides the password. */
export interface SecondFactors {
  twoFactor: boolean
  passkey: boolean
}

/** `POST /api/packages/approvals/reauthenticate`: the password and a two-factor code, or the password and a passkey. */
export const ReauthenticateForApprovalInput = z.strictObject({
  name: z.string().min(1).max(40),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  password: z.string().min(1).max(256),
  /** A TOTP or backup code. */
  code: z.string().trim().min(1).max(40).optional(),
  /** A passkey assertion (WebAuthn), as the browser gives it. */
  passkey: z.record(z.string(), z.unknown()).optional()
}).refine(input => (input.code === undefined) !== (input.passkey === undefined), { message: 'Give a two-factor code or a passkey, not both and never neither', params: { key: 'common.errors.codeOrPasskey' }, path: ['code'] })
export type ReauthenticateForApprovalInput = z.infer<typeof ReauthenticateForApprovalInput>

/** `POST /api/packages/approvals/:name/approve`. */
export const ApproveModuleInput = z.strictObject({
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  ticket: z.string().min(1).max(200),
  confirm: z.string().max(40),
  /** What the consent screen listed, as for installing: each capability, optional ones on or off, and the uses. */
  accepted: PackageConsentInput.default({ capabilities: {}, uses: [] }),
  /** Every finding's id (`ApprovalFinding.id`), each ticked. */
  acknowledged: z.array(z.string().min(1).max(400)).max(500)
})
export type ApproveModuleInput = z.input<typeof ApproveModuleInput>

export type { ModuleTrustLevel }

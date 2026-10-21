import * as z from 'zod'
import type { PluginTrustLevel } from '../../../kernel/plugins/trust'
import { AcceptedCapabilities } from './capabilities'

/*
 * Trust as the admin sees it (decision 0007): the instance's indicator (`GET /api/plugins/trust`), each plugin's badge
 * (`PluginInfo.trust`), and the approval flow's checks and inputs (to be built with the approval flow, plugin platform
 * design §7.1 pull request 11). Browser-safe.
 */

/** The instance's trust indicator (`GET /api/plugins/trust`, `InstanceTrustCard`). */
export interface TrustInfo {
  /** `SHADE_TRUSTED_PLUGIN_KEYS`: each key's name and the first 8 characters of its SHA-256. */
  keys: { name: string, fingerprint: string }[]
  /** `SHADE_PLUGIN_APPROVAL`. */
  approvalsOn: boolean
  /** Whether untrusted plugins may be installed (today's "Allow untrusted plugins" switch). */
  untrustedAllowed: boolean
  /** Whether development folders are loaded (`SHADE_DEV_PLUGINS`). */
  development: boolean
  counts: { trusted: number, untrusted: number }
}

/** The instance's indicator in the Plugins page's bar, as a key under `plugins.trust.indicator`. */
export function trustIndicator(info: Pick<TrustInfo, 'development' | 'approvalsOn'>): 'development' | 'signedAndApproved' | 'signedOnly' {
  if (info.development) return 'development'
  return info.approvalsOn ? 'signedAndApproved' : 'signedOnly'
}

/** One plugin's trust badge (`PluginTrustBadge`), from what SHADE worked out (`trustOf`); never a folder's path. */
export type PluginTrustView
  = | { level: 'trusted', by: 'signature', signedBy: string }
    | { level: 'trusted', by: 'approval', approvedBy: string | null, approvedAt: string, hash: string }
    | { level: 'trusted', by: 'development' }
    | { level: 'untrusted', by: 'sandbox', signedBy: string | null }

/** A known-vulnerable package version on the advisory list shipped with each SHADE release (decision 0019). */
export interface Advisory {
  /** `name@version`. */
  package: string
  id: string
  summary: string
}

/** The advisory list shipped inside a SHADE release. */
export interface AdvisoryList {
  /** The release date: the screen says "as of <date>". */
  asOf: string
  advisories: Advisory[]
}

/** The approval flow's checks of a server package, worked out from the package alone: information, not a gate. */
export interface ApprovalChecks {
  /** Shared modules and `node:` built-ins it imports; risky ones flagged. */
  imports: { module: string, risky: boolean }[]
  /** Capabilities and admin places its code uses that its declaration leaves out. */
  beyondDeclared: { capabilities: Record<string, string[]>, adminPlaces: string[] }
  /** Bundled dependencies on the advisory list; null when the package lists no `bundled` ("unknown"). */
  vulnerable: { advisories: Advisory[], asOf: string } | null
  /** Hosts the `network` capability declares, and hosts found in `https?://` literals that it doesn't. */
  hosts: { declared: string[], undeclared: string[] }
  /** Imports of test entries (`TEST_ENTRY_IMPORT`). */
  testEntries: string[]
  /** `process.env` reads anywhere in `plugin.mjs`, dependencies included. */
  environmentReads: number
  /** Whether its admin stylesheet is scoped (`tools/scope-css.ts`). */
  stylesheetScoped: boolean
}

/** A server package waiting for approval (`plugin_package_pending`), as the approval panel lists it. */
export interface PendingApproval {
  name: string
  version: string
  hash: string
  uploadedBy: string | null
  uploadedAt: string
}

/** `POST /api/plugins/approvals/reauthenticate`: the password and a two-factor code, or the password and a passkey. */
export const ReauthenticateForApprovalInput = z.strictObject({
  name: z.string().min(1).max(40),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  password: z.string().min(1).max(200),
  /** A TOTP or backup code. */
  code: z.string().min(1).max(40).optional(),
  /** A passkey assertion (WebAuthn), as the browser gives it. */
  passkey: z.record(z.string(), z.unknown()).optional()
}).refine(input => (input.code === undefined) !== (input.passkey === undefined), { message: 'Give a two-factor code or a passkey, not both and never neither' })
export type ReauthenticateForApprovalInput = z.infer<typeof ReauthenticateForApprovalInput>

/** `POST /api/plugins/approvals/:name/approve`. */
export const ApprovePluginInput = z.strictObject({
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  ticket: z.string().min(1).max(200),
  typedName: z.string().max(40),
  accepted: AcceptedCapabilities,
  /** Every check finding, each ticked. */
  acknowledged: z.array(z.string().min(1).max(300)).max(500)
})
export type ApprovePluginInput = z.infer<typeof ApprovePluginInput>

export type { PluginTrustLevel }

import type { ServiceContext } from '../../../kernel/context'
import type { ApprovePluginInput, ApprovalChecks, PendingApproval, ReauthenticateForApprovalInput } from '../shared/trust'

/*
 * The approval flow (decision 0007 point 6): a server package no trusted key signed becomes trusted when an admin
 * approves exactly its hash, after re-authenticating with the password and two-factor or a passkey. Exists only while
 * the operator switched it on (`SHADE_PLUGIN_APPROVAL`); otherwise every call is NOT_FOUND.
 *
 * Scaffold (plugin platform, Phase 3): the signatures only. Not exported from `@shadestack/core/services` until built:
 * every exported service must refuse before it does anything (exports/service-access.test.ts).
 */

/** Whether the operator switched approvals on; the API passes `config.pluginApprovals`. */
export interface ApprovalSetting {
  approvalsOn: boolean
}

/** Stores an uploaded server package as pending (one per name; a new upload replaces it); nothing runs. */
export async function submitForApproval(ctx: ServiceContext, setting: ApprovalSetting, file: Readonly<Record<string, unknown>>): Promise<PendingApproval> {
  void [ctx, setting, file]
  // TODO(Dimitri): §2.3 steps; `plugins.manage` plus `assertSignedIn`; NOT_FOUND when the setting is off; lock,
  // transaction, audit (plugin platform design §2.3 step 1: `plugin_package_pending`, audited `plugins.approval-requested`).
  throw new Error('Not built yet: submitForApproval')
}

/** The pending packages, each with its checks. */
export async function listPendingApprovals(ctx: ServiceContext, setting: ApprovalSetting): Promise<(PendingApproval & { checks: ApprovalChecks })[]> {
  void [ctx, setting]
  // TODO(Dimitri): §2.3 steps; `plugins.manage` plus `assertSignedIn`; NOT_FOUND when the setting is off; lock,
  // transaction, audit (plugin platform design §2.3 step 2).
  throw new Error('Not built yet: listPendingApprovals')
}

/**
 * Signs the admin in again for one approval: the password plus a TOTP or backup code, or the password plus a passkey,
 * never the password alone. Gives a single-use ticket (5 minutes, bound to the team member, the session and the hash).
 */
export async function reauthenticateForApproval(ctx: ServiceContext, setting: ApprovalSetting, sessionId: string, input: ReauthenticateForApprovalInput): Promise<{ ticket: string, expiresAt: string }> {
  void [ctx, setting, sessionId, input]
  // TODO(Dimitri): §2.3 steps; `plugins.manage` plus `assertSignedIn`; NOT_FOUND when the setting is off; lock,
  // transaction, audit (plugin platform design §2.3 step 4: ticket in the cache port as a SHA-256 hash, 5 attempts per
  // account per 15 minutes, failures audited `plugins.approve-failed`).
  throw new Error('Not built yet: reauthenticateForApproval')
}

/** Approves a pending package: records the approval, makes it the installed package, audits `plugins.approve`. */
export async function approvePluginPackage(ctx: ServiceContext, setting: ApprovalSetting, sessionId: string, name: string, input: ApprovePluginInput): Promise<{ approvalId: string }> {
  void [ctx, setting, sessionId, name, input]
  // TODO(Dimitri): §2.3 steps; `plugins.manage` plus `assertSignedIn`; NOT_FOUND when the setting is off; lock,
  // transaction, audit (plugin platform design §2.3 step 5: under `shade:plugin-packages`, insert `plugin_approvals`,
  // upsert `plugin_packages`, delete the pending row, record capability states; step 6: the `plugins` alert).
  throw new Error('Not built yet: approvePluginPackage')
}

/** Revokes an approval: the package is left out at the next start (reason `approval`). */
export async function revokePluginApproval(ctx: ServiceContext, setting: ApprovalSetting, approvalId: string): Promise<void> {
  void [ctx, setting, approvalId]
  // TODO(Dimitri): §2.3 steps; `plugins.manage` plus `assertSignedIn`; NOT_FOUND when the setting is off; lock,
  // transaction, audit (plugin platform design §2.3 step 9: sets `revoked_at`, audited `plugins.revoke`).
  throw new Error('Not built yet: revokePluginApproval')
}

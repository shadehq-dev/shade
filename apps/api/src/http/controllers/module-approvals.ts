import {
  approvalPasskeyOptions,
  approvalReview,
  approveModulePackage,
  discardPendingApproval,
  listPendingApprovals,
  reauthenticateForApproval,
  revokeModuleApproval,
  submitForApproval,
  teamIdentity
} from '@shadestack/core/services'
import { ApproveModuleInput, ReauthenticateForApprovalInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, FileBody, fileContentsOf, param } from '../input.ts'
import { forwardAuthHeaders } from '../middleware/auth.ts'

/*
 * The approval flow (routes/api.ts: /api/packages/approvals; decision 0011 point 6). Mounted only while the operator
 * switched it on (`SHADE_PACKAGE_APPROVAL`, `config.moduleApprovals`): otherwise every path answers 404. The services
 * check the setting again. `approvals` is a reserved module name, so this never meets `/api/packages/<name>/*`.
 */

const setting = (c: Ctx) => ({ approvalsOn: c.var.runtime.config.moduleApprovals })
const identity = async (c: Ctx) => teamIdentity(await c.var.runtime.auth, c.var.ctx, c.req.raw.headers)

/** Uploads a server package no trusted key signed: it waits for approval, nothing runs. */
export const store = async (c: Ctx) => {
  const upload = await body(c, FileBody)
  return c.json(await submitForApproval(c.var.ctx, setting(c), upload.file, fileContentsOf(upload)), 201)
}

/** The packages waiting for approval, each with its checks. */
export const index = async (c: Ctx) => c.json(await listPendingApprovals(c.var.ctx, setting(c)))

/** One waiting package: its checks, the consent, and whether this admin can sign in again with a second factor. */
export const show = async (c: Ctx) => c.json(await approvalReview(c.var.ctx, setting(c), await identity(c), param(c, 'name')))

/** A passkey challenge for signing in again, with its cookie. */
export async function passkeyOptions(c: Ctx) {
  const result = await approvalPasskeyOptions(c.var.ctx, setting(c), await identity(c))
  forwardAuthHeaders(c, result.headers)
  return c.json(result.value)
}

/** Signs in again (the password and a code or a passkey): a single-use ticket for five minutes. */
export const reauthenticate = async (c: Ctx) => c.json(await reauthenticateForApproval(c.var.ctx, setting(c), await identity(c), await body(c, ReauthenticateForApprovalInput)))

/** Approves a waiting package with the ticket: it is installed and runs after a restart. */
export const approve = async (c: Ctx) => c.json(await approveModulePackage(c.var.ctx, setting(c), await identity(c), param(c, 'name'), await body(c, ApproveModuleInput)), 201)

/** Discards a waiting package. */
export async function discard(c: Ctx) {
  await discardPendingApproval(c.var.ctx, setting(c), param(c, 'name'))
  return c.body(null, 204)
}

/** Revokes an approval: the module is switched off now and left out at the next start. */
export async function revoke(c: Ctx) {
  await revokeModuleApproval(c.var.ctx, setting(c), param(c, 'id'))
  return c.body(null, 204)
}

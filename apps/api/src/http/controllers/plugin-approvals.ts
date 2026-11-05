import {
  approvalPasskeyOptions,
  approvalReview,
  approvePluginPackage,
  discardPendingApproval,
  listPendingApprovals,
  reauthenticateForApproval,
  revokePluginApproval,
  submitForApproval,
  teamIdentity
} from '@shadestack/core/services'
import { ApprovePluginInput, ReauthenticateForApprovalInput } from '@shadestack/core/schema'
import * as z from 'zod'
import type { Ctx } from '../env'
import { body, param } from '../input'
import { forwardAuthHeaders } from '../middleware/auth'

/*
 * The approval flow (routes/api.ts: /api/plugins/approvals; decision 0007 point 6). Mounted only while the operator
 * switched it on (`SHADE_PLUGIN_APPROVAL`, `config.pluginApprovals`): otherwise every path answers 404. The services
 * check the setting again. `approvals` is a reserved plugin name, so this never meets `/api/plugins/<name>/*`.
 */

const setting = (c: Ctx) => ({ approvalsOn: c.var.runtime.config.pluginApprovals })
const identity = async (c: Ctx) => teamIdentity(await c.var.runtime.auth, c.var.ctx, c.req.raw.headers)

const UploadBody = z.object({ file: z.unknown() })

/** Uploads a server package no trusted key signed: it waits for approval, nothing runs. */
export const store = async (c: Ctx) => c.json(await submitForApproval(c.var.ctx, setting(c), (await body(c, UploadBody)).file), 201)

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
export const approve = async (c: Ctx) => c.json(await approvePluginPackage(c.var.ctx, setting(c), await identity(c), param(c, 'name'), await body(c, ApprovePluginInput)), 201)

/** Discards a waiting package. */
export async function discard(c: Ctx) {
  await discardPendingApproval(c.var.ctx, setting(c), param(c, 'name'))
  return c.body(null, 204)
}

/** Revokes an approval: the plugin is switched off now and left out at the next start. */
export async function revoke(c: Ctx) {
  await revokePluginApproval(c.var.ctx, setting(c), param(c, 'id'))
  return c.body(null, 204)
}

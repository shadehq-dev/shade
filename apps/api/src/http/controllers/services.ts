import { approveService, listServices, registerService, revokeService, serviceApprovalFactors, servicePasskeyOptions } from '@shadestack/core/services'
import { ApproveServiceInput, RegisterServiceInput } from '@shadestack/core/schema'
import type { Ctx } from '../env'
import { body, param } from '../input'
import { forwardAuthHeaders } from '../middleware/auth'

/*
 * The client's services (routes/api.ts: /api/services; decision 0024): registering a declaration, approving it after
 * signing in again (which gives the service its token, shown once), and revoking it. Admins only.
 */

const identity = (c: Ctx) => ({ auth: c.var.runtime.auth, headers: c.req.raw.headers })

/** Every service, with its status. */
export const index = async (c: Ctx) => c.json(await listServices(c.var.ctx))

/** Registers a declaration (`service.json`): it waits for approval, nothing runs. */
export const store = async (c: Ctx) => c.json(await registerService(c.var.ctx, await body(c, RegisterServiceInput)), 201)

/** The admin's own second factors, for the approval dialog. */
export const factors = async (c: Ctx) => c.json(await serviceApprovalFactors(c.var.ctx))

/** A passkey challenge for signing in again, with its cookie. */
export async function passkeyOptions(c: Ctx) {
  const result = await servicePasskeyOptions(c.var.ctx, identity(c))
  forwardAuthHeaders(c, result.headers)
  return c.json(result.value)
}

/** Approves a waiting service after signing in again: its token, shown once. */
export const approve = async (c: Ctx) => c.json(await approveService(c.var.ctx, identity(c), param(c, 'name'), await body(c, ApproveServiceInput)), 201)

/** Revokes a service: its token stops working at once. */
export const revoke = async (c: Ctx) => c.json(await revokeService(c.var.ctx, param(c, 'name')))

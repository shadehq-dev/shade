import { approveProgram, listPrograms, registerProgram, revokeProgram, programApprovalFactors, programHostState, programLogs, programMetrics, programPasskeyOptions, startProgram, stopProgram } from '@shadestack/core/services'
import { ApproveProgramInput, RegisterProgramInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, param } from '../input.ts'
import { forwardAuthHeaders } from '../middleware/auth.ts'

/*
 * The client's programs (routes/api.ts: /api/programs; decision 0002 point 14): registering a declaration, approving it after
 * signing in again (which gives the program its token, shown once when there is no host), and revoking it; with a host
 * (steps H5 and H6), its state there, starting it (with a new token each time) and stopping it, and its logs and
 * metrics. Admins only.
 */

const identity = async (c: Ctx) => ({ auth: await c.var.runtime.auth, headers: c.req.raw.headers })

/** Every program, with its status. */
export const index = async (c: Ctx) => c.json(await listPrograms(c.var.ctx))

/** Registers a declaration (`program.json`): it waits for approval, nothing runs. */
export const store = async (c: Ctx) => c.json(await registerProgram(c.var.ctx, await body(c, RegisterProgramInput)), 201)

/** The admin's own second factors, for the approval dialog. */
export const factors = async (c: Ctx) => c.json(await programApprovalFactors(c.var.ctx))

/** A passkey challenge for signing in again, with its cookie. */
export async function passkeyOptions(c: Ctx) {
  const result = await programPasskeyOptions(c.var.ctx, await identity(c))
  forwardAuthHeaders(c, result.headers)
  return c.json(result.value)
}

/** Approves a waiting program after signing in again: without a host, its token, shown once. */
export const approve = async (c: Ctx) => c.json(await approveProgram(c.var.ctx, await identity(c), param(c, 'name'), await body(c, ApproveProgramInput)), 201)

/** Revokes a program: its token stops working at once. */
export const revoke = async (c: Ctx) => c.json(await revokeProgram(c.var.ctx, param(c, 'name')))

/** The host: not set up, not reachable, or the programs it holds and how they are. */
export const host = async (c: Ctx) => c.json(await programHostState(c.var.ctx))

/** Starts an approved program on the host with a new token (202: the pull, scan and run go on). */
export const start = async (c: Ctx) => c.json(await startProgram(c.var.ctx, param(c, 'name')), 202)

/** Stops a program on the host. */
export const stop = async (c: Ctx) => c.json(await stopProgram(c.var.ctx, param(c, 'name')))

/** The last lines of a program's log on the host (`?lines=N`, 200 by default). */
export const logs = async (c: Ctx) => c.json(await programLogs(c.var.ctx, param(c, 'name'), c.req.query()))

/** A program's samples on the host (`?since=…`, the last day by default). */
export const metrics = async (c: Ctx) => c.json(await programMetrics(c.var.ctx, param(c, 'name'), c.req.query()))

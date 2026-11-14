import { auditExportFactors, auditExportPasskeyOptions, auditExportResult, confirmAuditExport, log, startAuditExport, createApiToken, createTeamMember, listApiTokens, listTokenRequests, listAudit, listAuditActions, listAutomationActions, listGivableRoles, listTeamMembers, revokeApiToken, updateTeamMember, resetTwoFactor, deleteTeamMember, sendInvitation } from '@shadestack/core/services'
import { AuditExportInput, AuditQuery, ConfirmAuditExportInput, CreateApiTokenInput, CreateTeamMemberInput, UpdateTeamMemberInput, TeamListQuery } from '@shadestack/core/schema'
import { attachmentHeaders, streamOf } from '../download.ts'
import { forwardAuthHeaders, requestMeta } from '../middleware/auth.ts'
import type { Ctx } from '../env.ts'
import { body, param, query } from '../input.ts'

/** The team, API tokens and the audit log (routes/api.ts: /api/team, /api/tokens, /api/audit). */
export const index = async (c: Ctx) => c.json(await listTeamMembers(c.var.ctx, query(c, TeamListQuery)))
/** The custom roles the caller may give on the Team screen (plugin roles: a plugin role's holder only those it manages). */
export const givableRoles = async (c: Ctx) => c.json(await listGivableRoles(c.var.ctx))
export const store = async (c: Ctx) => c.json(await createTeamMember(c.var.ctx, await body(c, CreateTeamMemberInput)), 201)
export const update = async (c: Ctx) => c.json(await updateTeamMember(c.var.ctx, param(c, 'id'), await body(c, UpdateTeamMemberInput)))

export async function destroy(c: Ctx) {
  await deleteTeamMember(c.var.ctx, param(c, 'id'))
  return c.json({ ok: true })
}

export const invite = async (c: Ctx) => c.json(await sendInvitation(c.var.ctx, param(c, 'id')))
export const resetTwoFactorFor = async (c: Ctx) => c.json(await resetTwoFactor(c.var.ctx, param(c, 'id')))

export const tokens = async (c: Ctx) => c.json(await listApiTokens(c.var.ctx))
/** A token's recent calls, newest first, a page at a time, of one status class or all (decision 0006 point 12). */
export const tokenRequests = async (c: Ctx) => c.json(await listTokenRequests(c.var.ctx, param(c, 'id'), c.req.query()))
/** The actions the caller may give an automation token (decision 0006 point 12). */
export const automationActions = async (c: Ctx) => c.json(await listAutomationActions(c.var.ctx))
/** Responds with `{ token, raw }`. The raw token is shown once and never retrievable again. */
export const storeToken = async (c: Ctx) => c.json(await createApiToken(c.var.ctx, await body(c, CreateApiTokenInput)), 201)

export async function revokeToken(c: Ctx) {
  await revokeApiToken(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}

export const audit = async (c: Ctx) => c.json(await listAudit(c.var.ctx, query(c, AuditQuery)))
export const auditActions = async (c: Ctx) => c.json(await listAuditActions(c.var.ctx))

/*
 * Exporting the audit log (decision 0019 point 12): admins only (`audit.export`), after signing in again; session only. The file
 * is streamed from one snapshot of the log, with its SHA-256 and entry count in headers for the admin to check.
 */
const identity = async (c: Ctx) => ({ auth: await c.var.runtime.auth, headers: c.req.raw.headers })

/** The admin's own second factors and the first day the log holds, for the dialog. */
export const auditExportFactorsOf = async (c: Ctx) => c.json(await auditExportFactors(c.var.ctx))

/** A passkey challenge for signing in again, with its cookie. */
export async function auditExportPasskey(c: Ctx) {
  const result = await auditExportPasskeyOptions(c.var.ctx, await identity(c))
  forwardAuthHeaders(c, result.headers)
  return c.json(result.value)
}

/** Signing in again for one export, its format and its filters: a ticket for five minutes. */
export const confirmExport = async (c: Ctx) => c.json(await confirmAuditExport(c.var.ctx, await identity(c), await body(c, ConfirmAuditExportInput)))

/**
 * The export itself, audited and emailed before the first byte: a form post the browser saves as it streams. A body
 * that does not match its hash ends with an error.
 */
export async function exportAudit(c: Ctx) {
  const form = await c.req.parseBody()
  const ticket = typeof form.ticket === 'string' ? form.ticket : ''
  const started = await startAuditExport(c.var.ctx, await identity(c), { ticket }, { ip: requestMeta(c).ip })
  const runtime = c.var.runtime
  async function* reported(): AsyncIterable<Uint8Array> {
    try {
      yield* started.body
    } catch (error) {
      log.error('an audit log export stopped', { error })
      void runtime.reportError({ source: 'api', scope: 'audit: export', error })
      throw error
    }
  }
  return new Response(streamOf(reported()), {
    headers: {
      ...attachmentHeaders(started.filename),
      'content-type': started.contentType,
      'content-length': String(started.bytes),
      'x-shade-sha256': started.sha256,
      'x-shade-entries': String(started.entries)
    }
  })
}

/** What the export started with a ticket holds (its count, size and SHA-256), for the dialog while the browser saves it. */
export const exportResult = async (c: Ctx) => c.json(await auditExportResult(c.var.ctx, await identity(c), await body(c, AuditExportInput)))

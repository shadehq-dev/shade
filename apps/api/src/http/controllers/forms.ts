import {
  connectFormPlugin,
  countUnreadFormSubmissions,
  deleteFormSubmission,
  deleteFormSubmissions,
  disconnectFormPlugin,
  exportFormSubmissions,
  listFormPlugins,
  listFormSubmissions,
  listSubmissionForms,
  markFormSubmission,
  resendFormSubmission,
  submitForm
} from '@shadestack/core/services'
import { attachmentHeaders } from '../download.ts'
import { FormPluginInput, FormSubmissionQuery, FormSubmitInput, MarkSubmissionInput } from '@shadestack/core/schema'
import { baseContext } from '../context.ts'
import type { Ctx } from '../env.ts'
import { body, param, query } from '../input.ts'
import { requestMeta } from '../middleware/auth.ts'

/** What visitors sent through a form (routes/api.ts: /api/forms; decision 0010). */
// The sidebar's badge: submissions not opened yet, over every form (decision 0010).
export const unreadCount = async (c: Ctx) => c.json(await countUnreadFormSubmissions(c.var.ctx))
// The selector: every form, and deleted forms that still have submissions (decision 8).
export const forms = async (c: Ctx) => c.json(await listSubmissionForms(c.var.ctx))
export const submissions = async (c: Ctx) => c.json(await listFormSubmissions(c.var.ctx, param(c, 'id'), query(c, FormSubmissionQuery)))
export const mark = async (c: Ctx) =>
  c.json(await markFormSubmission(c.var.ctx, param(c, 'id'), param(c, 'submission'), await body(c, MarkSubmissionInput)))
export const destroyAll = async (c: Ctx) => c.json(await deleteFormSubmissions(c.var.ctx, param(c, 'id')))

export async function exportCsv(c: Ctx) {
  const csv = await exportFormSubmissions(c.var.ctx, param(c, 'id'))
  return c.body(csv, 200, { 'content-type': 'text/csv; charset=utf-8', ...attachmentHeaders('submissions.csv') })
}

export async function destroy(c: Ctx) {
  await deleteFormSubmission(c.var.ctx, param(c, 'id'), param(c, 'submission'))
  return c.body(null, 204)
}

// The plugins connected to a form, which receive its submissions (decision 0010).
export const plugins = async (c: Ctx) => c.json(await listFormPlugins(c.var.ctx, param(c, 'id')))
export const connect = async (c: Ctx) => c.json(await connectFormPlugin(c.var.ctx, param(c, 'id'), await body(c, FormPluginInput)))
export const disconnect = async (c: Ctx) => c.json(await disconnectFormPlugin(c.var.ctx, param(c, 'id'), param(c, 'plugin')))
export const resend = async (c: Ctx) =>
  c.json(await resendFormSubmission(c.var.ctx, param(c, 'id'), param(c, 'submission'), await body(c, FormPluginInput)))

/** A visitor sends a form (routes/user.ts: POST /api/v1/user/forms/:id/submit; no session). */
export const submit = async (c: Ctx) =>
  c.json(await submitForm(baseContext(c.var.runtime, 'api'), param(c, 'id'), await body(c, FormSubmitInput), { ip: requestMeta(c).ip }))

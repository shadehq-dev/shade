import {
  countUnreadFormSubmissions,
  deleteFormSubmission,
  deleteFormSubmissions,
  exportFormSubmissions,
  listFormSubmissions,
  listSubmissionForms,
  markFormSubmission,
  submitForm
} from '@shadecms/shade/core'
import { FormSubmissionQuery, FormSubmitInput, MarkSubmissionInput } from '@shadecms/shade/schema'
import { baseContext } from '../context'
import type { Ctx } from '../env'
import { body, param, query } from '../input'
import { requestMeta } from '../middleware/auth'

/** What visitors sent through a form (routes/api.ts: /api/forms; decision 0012). */
// The sidebar's badge: submissions not opened yet, over every form (decision 0025).
export const unreadCount = async (c: Ctx) => c.json(await countUnreadFormSubmissions(c.var.ctx))
// The selector: every form, and deleted forms that still have submissions (decision 8).
export const forms = async (c: Ctx) => c.json(await listSubmissionForms(c.var.ctx))
export const submissions = async (c: Ctx) => c.json(await listFormSubmissions(c.var.ctx, param(c, 'id'), query(c, FormSubmissionQuery)))
export const mark = async (c: Ctx) =>
  c.json(await markFormSubmission(c.var.ctx, param(c, 'id'), param(c, 'submission'), await body(c, MarkSubmissionInput)))
export const destroyAll = async (c: Ctx) => c.json(await deleteFormSubmissions(c.var.ctx, param(c, 'id')))

export async function exportCsv(c: Ctx) {
  const csv = await exportFormSubmissions(c.var.ctx, param(c, 'id'))
  return c.body(csv, 200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="submissions.csv"', 'cache-control': 'no-store' })
}

export async function destroy(c: Ctx) {
  await deleteFormSubmission(c.var.ctx, param(c, 'id'), param(c, 'submission'))
  return c.body(null, 204)
}

/** A visitor sends a form (routes/visitor.ts: POST /api/v1/visitor/forms/:id/submit; no session). */
export const submit = async (c: Ctx) =>
  c.json(await submitForm(baseContext(c.var.runtime, 'api'), param(c, 'id'), await body(c, FormSubmitInput), { ip: requestMeta(c).ip }))

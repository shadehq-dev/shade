import { countUnreadFormSubmissions, deleteFormSubmission, deleteFormSubmissions, exportFormSubmissions, listFormSubmissions, listSubmissionForms, markFormSubmission } from '@shadecms/shade/core'
import { FormSubmissionQuery, MarkSubmissionInput } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import { body, param, query } from '../../http/input'

/** /api/forms/:id/submissions: what visitors sent through a form (decision 0012). */
export const formRoutes = new Hono<AppEnv>()
  // The sidebar's badge: submissions not opened yet, over every form (decision 0025).
  .get('/submissions/unread-count', async c => c.json(await countUnreadFormSubmissions(c.var.ctx)))
  // The selector: every form, and deleted forms that still have submissions (decision 8).
  .get('/submission-forms', async c => c.json(await listSubmissionForms(c.var.ctx)))
  .delete('/:id/submissions', async c => c.json(await deleteFormSubmissions(c.var.ctx, param(c, 'id'))))
  .put('/:id/submissions/:submission/read', async c => c.json(await markFormSubmission(c.var.ctx, param(c, 'id'), param(c, 'submission'), await body(c, MarkSubmissionInput))))
  .get('/:id/submissions', async c => c.json(await listFormSubmissions(c.var.ctx, param(c, 'id'), query(c, FormSubmissionQuery))))
  .get('/:id/submissions.csv', async (c) => {
    const csv = await exportFormSubmissions(c.var.ctx, param(c, 'id'))
    return c.body(csv, 200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="submissions.csv"', 'cache-control': 'no-store' })
  })
  .delete('/:id/submissions/:submission', async (c) => {
    await deleteFormSubmission(c.var.ctx, param(c, 'id'), param(c, 'submission'))
    return c.body(null, 204)
  })

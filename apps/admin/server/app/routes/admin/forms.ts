import { deleteFormSubmission, exportFormSubmissions, listFormSubmissions } from '@shadecms/shade/core'
import { FormSubmissionQuery } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import { param, query } from '../../http/input'

/** /api/forms/:id/submissions: what visitors sent through a form (decision 0012). */
export const formRoutes = new Hono<AppEnv>()
  .get('/:id/submissions', async c => c.json(await listFormSubmissions(c.var.ctx, param(c, 'id'), query(c, FormSubmissionQuery))))
  .get('/:id/submissions.csv', async (c) => {
    const csv = await exportFormSubmissions(c.var.ctx, param(c, 'id'))
    return c.body(csv, 200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="submissions.csv"', 'cache-control': 'no-store' })
  })
  .delete('/:id/submissions/:submission', async (c) => {
    await deleteFormSubmission(c.var.ctx, param(c, 'id'), param(c, 'submission'))
    return c.body(null, 204)
  })

import { deleteVisitor, getVisitorAccountSettings, listVisitors, updateVisitorAccountSettings } from '@shadecms/shade/core'
import { VisitorAccountSettings, VisitorListQuery } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import { body, param, query } from '../../http/input'

/** /api/visitors: switching visitor accounts on, the visitors, deleting one (decision 0016). */
export const visitorRoutes = new Hono<AppEnv>()
  .get('/settings', async c => c.json(await getVisitorAccountSettings(c.var.ctx)))
  .put('/settings', async c => c.json(await updateVisitorAccountSettings(c.var.ctx, await body(c, VisitorAccountSettings))))
  .get('/', async c => c.json(await listVisitors(c.var.ctx, query(c, VisitorListQuery))))
  .delete('/:id', async (c) => {
    await deleteVisitor(c.var.ctx, param(c, 'id'))
    return c.body(null, 204)
  })

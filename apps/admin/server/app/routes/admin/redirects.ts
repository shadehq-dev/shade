import { createRedirect, deleteRedirect, listRedirects } from '@shadecms/shade/core'
import { CreateRedirectInput, RedirectListQuery } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import { body, param, query } from '../../http/input'

/** /api/redirects: the site's redirects (decision 0012). */
export const redirectRoutes = new Hono<AppEnv>()
  .get('/', async c => c.json(await listRedirects(c.var.ctx, query(c, RedirectListQuery))))
  .post('/', async c => c.json(await createRedirect(c.var.ctx, await body(c, CreateRedirectInput)), 201))
  .delete('/:id', async (c) => {
    await deleteRedirect(c.var.ctx, param(c, 'id'))
    return c.body(null, 204)
  })

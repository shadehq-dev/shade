import { erasePersonalData, findPersonalData } from '@shadecms/shade/core'
import { PersonQuery } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import { body } from '../../http/input'

/**
 * /api/privacy: one person's data, by email address (decision 0019). POST for both, so the address travels in the
 * body and never ends up in a URL or a server log.
 */
export const privacyRoutes = new Hono<AppEnv>()
  .post('/find', async c => c.json(await findPersonalData(c.var.ctx, await body(c, PersonQuery))))
  .post('/erase', async c => c.json(await erasePersonalData(c.var.ctx, await body(c, PersonQuery))))

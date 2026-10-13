import { getRetention, previewPurge, purgeExpired, updateRetention } from '@shadecms/shade/core'
import { UpdateRetentionInput } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import { body } from '../../http/input'

/** /api/retention: how long each kind of personal data is kept (decision 0026). */
export const retentionRoutes = new Hono<AppEnv>()
  .get('/', async c => c.json(await getRetention(c.var.ctx)))
  .put('/', async c => c.json(await updateRetention(c.var.ctx, await body(c, UpdateRetentionInput))))
  // What the next clean-up deletes, and running it now (by the admin, audited as them).
  .get('/preview', async c => c.json(await previewPurge(c.var.ctx)))
  .post('/run', async c => c.json(await purgeExpired(c.var.ctx)))

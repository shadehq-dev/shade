import { getAnalytics, updateAnalyticsSettings } from '@shadecms/shade/core'
import { AnalyticsQuery, AnalyticsSettings } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import { body, query } from '../../http/input'

/** /api/analytics: the site's page views (decision 0012). */
export const analyticsRoutes = new Hono<AppEnv>()
  .get('/', async c => c.json(await getAnalytics(c.var.ctx, query(c, AnalyticsQuery))))
  .put('/settings', async c => c.json(await updateAnalyticsSettings(c.var.ctx, await body(c, AnalyticsSettings))))

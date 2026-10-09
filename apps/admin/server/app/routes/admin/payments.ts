import { getPaymentSettings, listPayments, updatePaymentSettings } from '@shadecms/shade/core'
import { PaymentListQuery, UpdatePaymentSettingsInput } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import { body, query } from '../../http/input'

/** /api/payments: the payments service's settings and the payments taken (decisions 0006, 0012). */
export const paymentRoutes = new Hono<AppEnv>()
  .get('/settings', async c => c.json(await getPaymentSettings(c.var.ctx)))
  .put('/settings', async c => c.json(await updatePaymentSettings(c.var.ctx, await body(c, UpdatePaymentSettingsInput))))
  .get('/', async c => c.json(await listPayments(c.var.ctx, query(c, PaymentListQuery))))

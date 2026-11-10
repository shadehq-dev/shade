import { getPaymentSettings, handlePaymentWebhook, listPayments, updatePaymentSettings } from '@shadestack/core/services'
import { PaymentListQuery, UpdatePaymentSettingsInput } from '@shadestack/core/schema'
import { baseContext } from '../context.ts'
import type { Ctx } from '../env.ts'
import { body, query } from '../input.ts'

/** The payments service's settings and the payments taken (routes/api.ts: /api/payments; decision 0010). */
export const settings = async (c: Ctx) => c.json(await getPaymentSettings(c.var.ctx))
export const updateSettings = async (c: Ctx) => c.json(await updatePaymentSettings(c.var.ctx, await body(c, UpdatePaymentSettingsInput)))
export const index = async (c: Ctx) => c.json(await listPayments(c.var.ctx, query(c, PaymentListQuery)))

/**
 * The payment provider's webhook (routes/user.ts; decision 0010): it only names a payment, which is then
 * re-fetched. Mollie does not sign it; the re-fetch is the check.
 */
export async function webhook(c: Ctx) {
  await handlePaymentWebhook(baseContext(c.var.runtime, 'api'), { rawBody: await c.req.text(), headers: Object.fromEntries(c.req.raw.headers) })
  return c.text('OK')
}

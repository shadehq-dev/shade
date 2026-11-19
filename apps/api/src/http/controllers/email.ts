import { blockEmailAddress, getEmailSettings, handleEmailWebhook, listBulkLists, listBulkSubscribers, listEmailLog, listEmailSuppressions, listEmailTemplates, renewEmailWebhook, resetEmailTemplate, sendEmailTemplateTest, sendTestEmail, unblockEmailAddress, updateEmailSettings, updateEmailTemplate } from '@shadestack/core/services'
import { BlockEmailAddressInput, BulkSubscribersQuery, EmailLogQuery, EmailSuppressionQuery, ResetEmailTemplateInput, SendEmailTemplateTestInput, SendTestEmailInput, UpdateEmailSettingsInput, UpdateEmailTemplateInput } from '@shadestack/core/schema'
import { baseContext } from '../context.ts'
import type { Ctx } from '../env.ts'
import { body, param, query } from '../input.ts'

/** The email service's settings, test email and log (routes/api.ts: /api/email; decision 0010). */
export const settings = async (c: Ctx) => c.json(await getEmailSettings(c.var.ctx))
export const updateSettings = async (c: Ctx) => c.json(await updateEmailSettings(c.var.ctx, await body(c, UpdateEmailSettingsInput)))
export const test = async (c: Ctx) => c.json(await sendTestEmail(c.var.ctx, await body(c, SendTestEmailInput)))
export const log = async (c: Ctx) => c.json(await listEmailLog(c.var.ctx, query(c, EmailLogQuery)))

/** Blocked addresses (decision 0010 point 29): the list, blocking one by hand and lifting a block; `settings.update`, audited. */
export const suppressions = async (c: Ctx) => c.json(await listEmailSuppressions(c.var.ctx, query(c, EmailSuppressionQuery)))
export const block = async (c: Ctx) => c.json(await blockEmailAddress(c.var.ctx, await body(c, BlockEmailAddressInput)), 201)
export async function unblock(c: Ctx) {
  await unblockEmailAddress(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}
/** Plugins' mailing lists (decision 0010 point 31.8): the lists with their counts and sends, and one list's subscribers; `private.read`. */
export const lists = async (c: Ctx) => c.json(await listBulkLists(c.var.ctx))
export const subscribers = async (c: Ctx) => c.json(await listBulkSubscribers(c.var.ctx, param(c, 'plugin'), param(c, 'list'), query(c, BulkSubscribersQuery)))

/** A new webhook address for Brevo, shown in this answer only. */
export const renewWebhook = async (c: Ctx) => c.json(await renewEmailWebhook(c.var.ctx))

/**
 * The wording of core's emails (decision 0010 point 30): the list, saving and resetting one language of an email, and a test
 * of the text being edited to the admin's own address; `settings.update`, audited.
 */
export const templates = async (c: Ctx) => c.json({ items: await listEmailTemplates(c.var.ctx) })
export const updateTemplate = async (c: Ctx) => c.json(await updateEmailTemplate(c.var.ctx, param(c, 'id'), param(c, 'language'), await body(c, UpdateEmailTemplateInput)))
export const resetTemplate = async (c: Ctx) => c.json(await resetEmailTemplate(c.var.ctx, param(c, 'id'), param(c, 'language'), query(c, ResetEmailTemplateInput)))
export const testTemplate = async (c: Ctx) => c.json(await sendEmailTemplateTest(c.var.ctx, param(c, 'id'), await body(c, SendEmailTemplateTestInput)))

/**
 * Brevo's webhook (routes/account.ts; decision 0010 point 29): a hint only, confirmed with Brevo before anything changes. A wrong
 * token answers 404; anything else answers at once, so Brevo never learns what SHADE made of it. The body is not kept.
 */
export async function webhook(c: Ctx) {
  const body = await c.req.json<unknown>().catch(() => null)
  await handleEmailWebhook(baseContext(c.var.runtime, 'api'), param(c, 'token'), body)
  return c.text('OK')
}

import { getEmailSettings, listEmailLog, sendTestEmail, updateEmailSettings } from '@shadestack/core/services'
import { EmailLogQuery, SendTestEmailInput, UpdateEmailSettingsInput } from '@shadestack/core/schema'
import type { Ctx } from '../env'
import { body, query } from '../input'

/** The email service's settings, test email and log (routes/api.ts: /api/email; decisions 0012, 0020). */
export const settings = async (c: Ctx) => c.json(await getEmailSettings(c.var.ctx))
export const updateSettings = async (c: Ctx) => c.json(await updateEmailSettings(c.var.ctx, await body(c, UpdateEmailSettingsInput)))
export const test = async (c: Ctx) => c.json(await sendTestEmail(c.var.ctx, await body(c, SendTestEmailInput)))
export const log = async (c: Ctx) => c.json(await listEmailLog(c.var.ctx, query(c, EmailLogQuery)))

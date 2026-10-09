import { getEmailSettings, listEmailLog, sendTestEmail, updateEmailSettings } from '@shadecms/shade/core'
import { EmailLogQuery, SendTestEmailInput, UpdateEmailSettingsInput } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import { body, query } from '../../http/input'

/** /api/email: the email service's settings, test email and log (decisions 0012, 0020). */
export const emailRoutes = new Hono<AppEnv>()
  .get('/settings', async c => c.json(await getEmailSettings(c.var.ctx)))
  .put('/settings', async c => c.json(await updateEmailSettings(c.var.ctx, await body(c, UpdateEmailSettingsInput))))
  .post('/test', async c => c.json(await sendTestEmail(c.var.ctx, await body(c, SendTestEmailInput))))
  .get('/log', async c => c.json(await listEmailLog(c.var.ctx, query(c, EmailLogQuery))))

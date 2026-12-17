import type { ServiceContext } from '../../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../../kernel/db/index.ts'
import { conflict } from '../../../../../kernel/errors.ts'
import { readProviderSecrets, readProviderSettings } from '../../../../../kernel/providers/index.ts'
import { EmailSettings, type EmailSettingsView } from '../../shared/email.ts'
import { createBrevoDriver } from './brevo.ts'
import { createSmtpDriver } from './smtp.ts'
import type { EmailDriver } from './types.ts'
import { mailPort } from '../../../../../kernel/service-ports.ts'

/*
 * The email settings as stored, and the driver they choose: shared by sending (email.ts) and the bounces (events.ts),
 * never exported beyond the email part.
 */

export const PROVIDER = 'email'

/** Where Brevo's webhook token is kept, sealed with the vault, beside the API key (decision 0013 point 22). */
export const WEBHOOK_SECRET = 'brevoWebhookToken'

/** The stored settings and which secrets exist. */
export async function stored(db: DbOrTx): Promise<{ settings: EmailSettings | null, secrets: EmailSettingsView['secrets'] }> {
  const { settings, secrets } = await readProviderSettings(db, PROVIDER)
  const parsed = EmailSettings.safeParse(settings)
  return { settings: parsed.success ? parsed.data : null, secrets: { smtpPassword: !!secrets.smtpPassword, brevoApiKey: !!secrets.brevoApiKey } }
}

export const isConfigured = (settings: EmailSettings | null, secrets: EmailSettingsView['secrets']): boolean =>
  !!settings && (settings.driver === 'brevo' ? secrets.brevoApiKey : !!settings.smtp.host)

/** The driver the settings choose (or the mail port registered for this context, in tests — RS10f: `ctx.mail` is gone). */
export async function driverFor(ctx: ServiceContext, settings: EmailSettings): Promise<EmailDriver> {
  const override = mailPort(ctx)
  if (override) return override
  const secrets = await readProviderSecrets(ctx, PROVIDER, ['smtpPassword', 'brevoApiKey'])
  if (settings.driver === 'brevo') {
    if (!secrets.brevoApiKey) throw conflict({ key: 'email.errors.noBrevoKey' }, 'Email is not set up: the Brevo API key is missing')
    return createBrevoDriver({ apiKey: secrets.brevoApiKey })
  }
  return createSmtpDriver({ ...settings.smtp, password: secrets.smtpPassword ?? null, internal: ctx.internalSmtp === true })
}

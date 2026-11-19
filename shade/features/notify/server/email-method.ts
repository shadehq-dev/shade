import { systemActor } from '../../../kernel/actor.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { sendEmail } from '../../email/server/index.ts'
import { registerNotificationMethod } from './methods.ts'

/*
 * Email, notify's first notification method (decision 0049 point 9.6): the email service's own send (SMTP or Brevo), behind the
 * provider `email`. The person's address is the one the plugin wrote to, so it needs no opt-in.
 */

/**
 * The context a notification method sends in: core's own (no plugin), as the system (decision 0006 point 14), with the database, the vault
 * for the email service's secrets and the test driver. The notify capability covers its notification methods, so the plugin needs
 * no `email` of its own.
 */
export const methodContext = (ctx: ServiceContext): ServiceContext => ({
  db: ctx.db,
  actor: systemActor('notify'),
  via: ctx.via,
  ...(ctx.vault ? { vault: ctx.vault } : {}),
  ...(ctx.mail ? { mail: ctx.mail } : {})
}) as ServiceContext

registerNotificationMethod({
  name: 'email',
  provider: 'email',
  needsOptIn: false,
  addressOf: person => person.email,
  send: async (ctx, delivery) => {
    const result = await sendEmail(methodContext(ctx), {
      to: [delivery.to],
      subject: delivery.subject,
      text: delivery.text,
      ...(delivery.replyTo ? { replyTo: delivery.replyTo } : {}),
      ...(delivery.attachments ? { attachments: delivery.attachments } : {})
    }, { source: delivery.plugin })
    // A blocked address (decision 0010 point 29), or over the instance's emails-per-day limit (decision 0002 point 17).
    if (result.suppressed.length) return 'suppressed'
    if (result.limited) return 'limited'
    return 'sent'
  }
})

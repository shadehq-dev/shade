import { rootContext, type ServiceContext } from '../../../../kernel/context.ts'
import { mailPort, registerServicePortsFor } from '../../../../kernel/service-ports.ts'
import { sendEmail } from '../../../email/email/server/index.ts'
import { registerNotificationMethod } from './methods.ts'
import { db } from './data.ts'

/*
 * Email, notify's first notification method (decision 0002 point 9.6): the email service's own send (SMTP or Brevo), behind the
 * provider `email`. The person's address is the one the module wrote to, so it needs no opt-in.
 */

/**
 * The context a notification method sends in: core's own (no module), as the system (decision 0010 point 16), with the database and the
 * vault for the email service's secrets. The mail driver a test registered with the kernel (RS10f: `ctx.mail` is gone from the
 * context) is registered for this context too, so email sends with it. The notify capability covers its notification
 * methods, so the module needs no `email` of its own.
 */
const methodContext = (ctx: ServiceContext): ServiceContext => {
  const made = rootContext(db(ctx), 'notify', {
    via: ctx.via,
    ...(ctx.vault ? { vault: ctx.vault } : {})
  })
  const mail = mailPort(ctx)
  return mail ? registerServicePortsFor(made, { mail }) : made
}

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
    // A blocked address (decision 0013 point 22), or over the instance's emails-per-day limit (decision 0004 point 15).
    if (result.suppressed.length) return 'suppressed'
    if (result.limited) return 'limited'
    return 'sent'
  }
})

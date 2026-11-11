import { createTransport } from 'nodemailer'
import { EmailRejectedError } from '../../../../kernel/ports.ts'
import type { EmailDriver } from './types.ts'

export interface SmtpOptions {
  host: string
  port: number
  /** TLS from the start (465). Otherwise STARTTLS is required, never plain text. */
  secure: boolean
  username: string
  password: string | null
}

/** SMTP through nodemailer (decision 0010): any provider the client already has. */
export function createSmtpDriver(options: SmtpOptions): EmailDriver {
  const transport = createTransport({
    host: options.host,
    port: options.port,
    secure: options.secure,
    requireTLS: !options.secure,
    ...(options.username ? { auth: { user: options.username, pass: options.password ?? '' } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000
  })
  return {
    async send(message) {
      let info
      try {
        info = await transport.sendMail({
          from: { name: message.from.name, address: message.from.address },
          to: message.to,
          subject: message.subject,
          text: message.text,
          ...(message.replyTo ? { replyTo: message.replyTo } : {}),
          ...(message.attachments?.length ? { attachments: message.attachments.map(file => ({ filename: file.filename, contentType: file.contentType, content: file.content, encoding: 'base64' })) } : {})
        })
      } catch (error) {
        // Every recipient refused with a permanent answer while sending (decision 0043): hard bounces. A 4xx, a time-out or a
        // connection error stays a delivery failure, tried again.
        const refused = permanentRefusal(error)
        if (refused) throw new EmailRejectedError(refused.addresses.length ? refused.addresses : message.to.map(address => address.toLowerCase()), refused.code)
        throw error
      }
      // Some recipients refused, the others accepted: the refused ones with a 5xx are hard bounces.
      const rejected = (info.rejectedErrors ?? []).flatMap(error => isPermanent(error) ? recipientsOf(error) : [])
      return { ...(typeof info.messageId === 'string' ? { messageId: info.messageId.slice(0, 200) } : {}), ...(rejected.length ? { rejected } : {}) }
    }
  }
}

interface SmtpError { code?: unknown, responseCode?: unknown, rejected?: unknown, recipient?: unknown }

/** A 5xx answer to a recipient (nodemailer's `EENVELOPE`), never a connection error or a time-out. */
function isPermanent(error: unknown): error is SmtpError {
  const found = error as SmtpError | null
  return !!found && found.code === 'EENVELOPE' && typeof found.responseCode === 'number' && found.responseCode >= 500 && found.responseCode <= 599
}

/** The addresses an envelope error names, lower case. */
function recipientsOf(error: SmtpError): string[] {
  const named = Array.isArray(error.rejected) ? error.rejected : typeof error.recipient === 'string' ? [error.recipient] : []
  return named.filter((value): value is string => typeof value === 'string').map(address => address.toLowerCase())
}

/** The addresses and the code when sending failed with a permanent refusal, else null. */
export function permanentRefusal(error: unknown): { addresses: string[], code: string } | null {
  if (!isPermanent(error)) return null
  return { addresses: recipientsOf(error), code: String(error.responseCode) }
}

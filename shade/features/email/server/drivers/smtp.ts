import { createTransport } from 'nodemailer'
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
      await transport.sendMail({
        from: { name: message.from.name, address: message.from.address },
        to: message.to,
        subject: message.subject,
        text: message.text,
        ...(message.replyTo ? { replyTo: message.replyTo } : {}),
        ...(message.attachments?.length ? { attachments: message.attachments.map(file => ({ filename: file.filename, contentType: file.contentType, content: file.content, encoding: 'base64' })) } : {})
      })
    }
  }
}

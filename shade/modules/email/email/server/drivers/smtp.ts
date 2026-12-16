import { isIP } from 'node:net'
import { createTransport } from 'nodemailer'
import { throughBreaker, type BreakerJudgement } from '../../../../../kernel/breaker.ts'
import { checkedAddress, OutboundRefusal, type OutboundSeams } from '../../../../../kernel/outbound.ts'
import { EmailRejectedError } from '../../../../../kernel/ports.ts'
import type { EmailDriver } from './types.ts'

interface SmtpOptions {
  host: string
  port: number
  /** TLS from the start (465). Otherwise STARTTLS is required, never plain text. */
  secure: boolean
  username: string
  password: string | null
  /** The host may be an address inside the server's own network (`SHADE_SMTP_ALLOW_INTERNAL`: a relay of the instance's own, a mail catcher). */
  internal: boolean
}

/** How long resolving the host may take. */
const RESOLVE_TIMEOUT_MS = 10_000

/**
 * SMTP through nodemailer (decision 0013): any provider the client already has. Before each send the host is resolved
 * once and checked as every call out is (`checkedAddress`, kernel/outbound.ts; security review S7): an address inside the
 * server's own network is refused (`OutboundRefusal`) unless `internal`, and the connection goes to the address that was
 * checked, so DNS rebinding can't swap it; TLS still checks the certificate against the host's name. `seams` stand in
 * for the resolver in tests.
 */
export function createSmtpDriver(options: SmtpOptions, seams: Pick<OutboundSeams, 'resolve'> = {}): EmailDriver {
  const transportTo = (address: string) => createTransport({
    host: address,
    port: options.port,
    // The host's name for TLS (SNI and the certificate), unless it was an address itself.
    ...(isIP(options.host) ? {} : { servername: options.host }),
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
        info = await throughBreaker('email', `${options.host}:${options.port}`, async () => {
          const address = await checkedAddress(new URL(`smtp://${options.host}:${options.port}`), options.internal, seams, AbortSignal.timeout(RESOLVE_TIMEOUT_MS))
          return transportTo(address).sendMail({
            from: { name: message.from.name, address: message.from.address },
            to: message.to,
            subject: message.subject,
            text: message.text,
            ...(message.replyTo ? { replyTo: message.replyTo } : {}),
            ...(message.headers ? { headers: message.headers } : {}),
            ...(message.attachments?.length ? { attachments: message.attachments.map(file => ({ filename: file.filename, contentType: file.contentType, content: file.content, encoding: 'base64' })) } : {})
          })
        }, { timeoutMs: 30_000, judge: judgeSmtp })
      } catch (error) {
        // Every recipient refused with a permanent answer while sending (decision 0013 point 22): hard bounces. A 4xx, a time-out, a
        // connection error or a 5xx to the sender or the message (MAIL FROM, DATA) stays a delivery failure, tried again.
        const refused = permanentRefusal(error)
        if (refused) throw new EmailRejectedError(refused.addresses, refused.code)
        throw error
      }
      // Some recipients refused, the others accepted: the refused ones with a 5xx are hard bounces.
      const rejected = (info.rejectedErrors ?? []).flatMap(error => isPermanent(error) ? recipientsOf(error) : [])
      return { ...(typeof info.messageId === 'string' ? { messageId: info.messageId.slice(0, 200) } : {}), ...(rejected.length ? { rejected } : {}) }
    }
  }
}

interface SmtpError { code?: unknown, responseCode?: unknown, command?: unknown, rejected?: unknown, recipient?: unknown }

/** nodemailer's codes for a server that could not be reached or did not answer in time. */
const UNREACHABLE = new Set(['ECONNECTION', 'ETIMEDOUT', 'EDNS', 'ESOCKET', 'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND'])

/**
 * How a send went, for the `email` breaker (decision 0018 point 13.4): no connection (a host not found among them), a
 * time-out or a 421 ("service not available") is a failure; any other answer, a refused recipient or a wrong password
 * among them, is the server up; a host the rules refused is neither.
 */
export function judgeSmtp(outcome: { result: unknown } | { error: unknown }): BreakerJudgement {
  if (!('error' in outcome)) return { kind: 'answer' }
  // A host the rules refuse was never called: the server is neither up nor down.
  if (outcome.error instanceof OutboundRefusal) return { kind: 'neither' }
  const found = (outcome.error ?? {}) as SmtpError
  if (found.responseCode === 421) return { kind: 'failure', note: '421' }
  if (typeof found.code === 'string' && UNREACHABLE.has(found.code)) return { kind: 'failure', note: found.code === 'ETIMEDOUT' ? 'timeout' : 'connection' }
  if (typeof found.responseCode === 'number') return { kind: 'answer' }
  return { kind: 'failure', note: 'connection' }
}

/**
 * A 5xx answer to a recipient (nodemailer's `EENVELOPE` at `RCPT TO`), never a connection error or a time-out. nodemailer
 * raises the same code for a 5xx to `MAIL FROM` (a sender the relay refuses) or `DATA` (too large, refused as spam):
 * no recipient is at fault there.
 */
function isPermanent(error: unknown): error is SmtpError {
  const found = error as SmtpError | null
  return !!found && found.code === 'EENVELOPE' && found.command === 'RCPT TO' && typeof found.responseCode === 'number' && found.responseCode >= 500 && found.responseCode <= 599
}

/** The addresses an envelope error names, lower case. */
function recipientsOf(error: SmtpError): string[] {
  const named = Array.isArray(error.rejected) ? error.rejected : typeof error.recipient === 'string' ? [error.recipient] : []
  return named.filter((value): value is string => typeof value === 'string').map(address => address.toLowerCase())
}

/** The addresses and the code when sending failed with a permanent refusal of named recipients, else null. */
export function permanentRefusal(error: unknown): { addresses: string[], code: string } | null {
  if (!isPermanent(error)) return null
  const addresses = recipientsOf(error)
  return addresses.length ? { addresses, code: String(error.responseCode) } : null
}

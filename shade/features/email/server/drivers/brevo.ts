import type { EmailDriver } from './types.ts'

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email'

/** Brevo's transactional email API over fetch (decision 0010). */
export function createBrevoDriver(options: { apiKey: string, fetch?: typeof fetch }): EmailDriver {
  const fetchImpl = options.fetch ?? globalThis.fetch
  return {
    async send(message) {
      const response = await fetchImpl(BREVO_URL, {
        method: 'POST',
        headers: { 'api-key': options.apiKey, 'content-type': 'application/json', 'accept': 'application/json' },
        body: JSON.stringify({
          sender: { name: message.from.name, email: message.from.address },
          to: message.to.map(email => ({ email })),
          subject: message.subject,
          textContent: message.text,
          ...(message.replyTo ? { replyTo: { email: message.replyTo } } : {}),
          ...(message.attachments?.length ? { attachment: message.attachments.map(file => ({ name: file.filename, content: file.content })) } : {})
        }),
        signal: AbortSignal.timeout(15_000)
      })
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { message?: string } | null
        throw new Error(`Brevo answered ${response.status}${body?.message ? `: ${body.message}` : ''}`)
      }
    }
  }
}

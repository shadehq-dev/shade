import { throughBreaker } from '../../../../../kernel/breaker.ts'
import { EmailRateLimitedError, type EmailEvent } from '../../../../../kernel/ports.ts'
import type { EmailDriver } from './types.ts'

const BREVO_API = 'https://api.brevo.com/v3'

/** Brevo's blocked list reasons that are a hard bounce or a complaint (decision 0013 point 22). */
const BLOCKED_KINDS: Readonly<Record<string, EmailEvent['kind']>> = { hardBounce: 'hard', contactFlaggedAsSpam: 'complaint' }
/** The webhook's event names SHADE reads; every other event is ignored. */
const WEBHOOK_KINDS: Readonly<Record<string, EmailEvent['kind']>> = { hard_bounce: 'hard', soft_bounce: 'soft', spam: 'complaint', complaint: 'complaint' }
/** How far back a hard bounce or complaint is looked for when it is confirmed. */
const CONFIRM_WINDOW_MS = 6 * 60 * 60_000

const day = (at: Date) => at.toISOString().slice(0, 10)
const lower = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : '')

/**
 * Brevo's transactional email API over fetch (decision 0013), and what it tells of bounces and complaints (decision
 * 0013 point 22): its webhook is only a hint (Brevo signs nothing), confirmed with Brevo's own API and the stored key. A hard
 * bounce or complaint is looked for in the blocked list (the sending rate limit); soft bounces are read once an hour
 * from the events endpoint (300 requests an hour on the general plans), never once per webhook. A `429` throws
 * `EmailRateLimitedError` with Brevo's reset time, so a queued job tries again then.
 */
export function createBrevoDriver(options: { apiKey: string, fetch?: typeof fetch }): EmailDriver {
  const plainFetch = options.fetch ?? globalThis.fetch
  // Every call through the `email` breaker for Brevo's host (decision 0018 point 13).
  const fetchImpl = (url: string, init: RequestInit) => throughBreaker('email', url, () => plainFetch(url, init), { timeoutMs: 15_000 })
  const headers = { 'api-key': options.apiKey, 'accept': 'application/json' }

  async function get<T>(path: string, query: Record<string, string>): Promise<T> {
    const response = await fetchImpl(`${BREVO_API}${path}?${new URLSearchParams(query)}`, { headers, signal: AbortSignal.timeout(15_000) })
    if (response.status === 429) {
      const reset = Number(response.headers.get('x-sib-ratelimit-reset'))
      throw new EmailRateLimitedError((Number.isFinite(reset) && reset > 0 ? reset : 60) * 1000)
    }
    if (!response.ok) throw new Error(`Brevo answered ${response.status} for ${path}`)
    return await response.json() as T
  }

  /** The blocked contacts from `since` on, as hard bounces and complaints (other reasons are not SHADE's). */
  async function blocked(since: Date, now: Date): Promise<EmailEvent[]> {
    const body = await get<{ contacts?: { email?: unknown, reason?: { code?: unknown }, blockedAt?: unknown }[] }>('/smtp/blockedContacts', { startDate: day(since), endDate: day(now), limit: '100', sort: 'desc' })
    return (body.contacts ?? []).flatMap((contact) => {
      const kind = BLOCKED_KINDS[String(contact.reason?.code)]
      const at = typeof contact.blockedAt === 'string' ? Date.parse(contact.blockedAt) : Number.NaN
      const address = lower(contact.email)
      return kind && address && !(at < since.getTime()) ? [{ kind, address }] : []
    })
  }

  return {
    async send(message) {
      const response = await fetchImpl(`${BREVO_API}/smtp/email`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          sender: { name: message.from.name, email: message.from.address },
          to: message.to.map(email => ({ email })),
          subject: message.subject,
          textContent: message.text,
          ...(message.replyTo ? { replyTo: { email: message.replyTo } } : {}),
          ...(message.headers ? { headers: message.headers } : {}),
          ...(message.attachments?.length ? { attachment: message.attachments.map(file => ({ name: file.filename, content: file.content })) } : {})
        }),
        signal: AbortSignal.timeout(15_000)
      })
      const body = await response.json().catch(() => null) as { message?: string, messageId?: unknown } | null
      if (!response.ok) throw new Error(`Brevo answered ${response.status}${body?.message ? `: ${body.message}` : ''}`)
      return typeof body?.messageId === 'string' ? { messageId: body.messageId.slice(0, 200) } : {}
    },

    parseEvent(body) {
      if (!body || typeof body !== 'object') return null
      const fields = body as Record<string, unknown>
      const kind = WEBHOOK_KINDS[String(fields.event)]
      const address = lower(fields.email)
      if (!kind || !address || address.length > 254) return null
      const messageId = fields['message-id']
      return { kind, address, ...(typeof messageId === 'string' && messageId.length <= 200 ? { messageId } : {}) }
    },

    async confirmEvent(event, now) {
      // Soft bounces are confirmed together, once an hour (`recentEvents`).
      if (event.kind === 'soft') return false
      const since = new Date(now.getTime() - CONFIRM_WINDOW_MS)
      return (await blocked(since, now)).some(found => found.address === event.address && found.kind === event.kind)
    },

    async recentEvents(since, now) {
      const soft = await get<{ events?: { email?: unknown, date?: unknown, messageId?: unknown }[] }>('/smtp/statistics/events', { event: 'softBounces', startDate: day(since), endDate: day(now), limit: '2500', sort: 'desc' })
      const softEvents = (soft.events ?? []).flatMap((found) => {
        const address = lower(found.email)
        const at = typeof found.date === 'string' ? Date.parse(found.date) : Number.NaN
        if (!address || at < since.getTime()) return []
        return [{ kind: 'soft' as const, address, ...(typeof found.messageId === 'string' ? { messageId: found.messageId } : {}) }]
      })
      return [...softEvents, ...await blocked(since, now)]
    }
  }
}

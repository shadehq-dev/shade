import { confirmBulkSubscription, definePlugin, requestBulkSubscription, sendBulkEmail, unsubscribeBulk, type PluginRequest, type ServiceContext } from '@shadestack/plugin-sdk/server'

/** The list's consent text, as a sign-up form would show it: this exact text is kept as the proof. */
const CONSENT_TEXT = 'I want to receive the launch announcements by email. I can unsubscribe at any time.'

const rateLimit = { limit: 120, windowMs: 60_000, key: 'ip' } as const

/** The address of one of this plugin's public routes, on the account API the visitors reach. */
const routeUrl = (ctx: ServiceContext, path: string) => `${(ctx.accountUrl ?? 'http://localhost').replace(/\/+$/, '')}/api/v1/account/newsletter-probe${path}`

const token = (request: PluginRequest): string => (typeof request.query.token === 'string' ? request.query.token : '')

/**
 * A fixture of core's tests (decision 0002 point 9.9, batch C4): the newsletter plugin's planned flow (NW1 of
 * plans/newsletter-next-2026-11-17.md), written against the public plugin SDK only: a sign-up with double opt-in,
 * one-click unsubscribe and suppression per list. The visitor's answers never say whether an address is known.
 * `POST /subscribe` takes `{ address, list? }`, `POST /confirm?token=` confirms, `POST /unsubscribe?token=` leaves (a mail
 * program's one click posts here too), and `POST /send` (a team member) mails one subscriber of a list. A `GET` never
 * changes anything: mail scanners follow links. No instance ever has it.
 */
export default definePlugin({
  name: 'newsletter-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin with a mailing list.',
  capabilities: { http: {}, email: {} },
  server: {
    routes: [
      {
        method: 'POST',
        path: '/subscribe',
        auth: 'public',
        rateLimit: { limit: 30, windowMs: 60_000, key: 'ip' },
        handler: async (ctx, request) => {
          const body = (typeof request.body === 'object' && request.body !== null ? request.body : {}) as { address?: unknown, list?: unknown }
          await requestBulkSubscription(ctx, {
            list: typeof body.list === 'string' ? body.list : 'launch',
            address: String(body.address ?? ''),
            consentText: CONSENT_TEXT,
            source: '/newsletter',
            confirmUrl: routeUrl(ctx, '/confirm'),
            subject: 'Please confirm your subscription',
            text: 'Follow this link to confirm that you want the launch announcements:\n\n{confirmUrl}\n\nIf this was not you, ignore this mail.'
          })
          return { ok: true }
        }
      },
      {
        method: 'POST',
        path: '/confirm',
        auth: 'public',
        rateLimit,
        handler: async (ctx, request) => ({ confirmed: await confirmBulkSubscription(ctx, { token: token(request) }) })
      },
      {
        method: 'POST',
        path: '/unsubscribe',
        auth: 'public',
        rateLimit,
        // A mail program's one click posts `List-Unsubscribe=One-Click` as a form; the button on the page posts without it.
        handler: async (ctx, request) => ({
          unsubscribed: await unsubscribeBulk(ctx, { token: token(request), via: request.rawBody?.includes('List-Unsubscribe=One-Click') ? 'one-click' : 'link' })
        }),
        rawBody: true
      },
      {
        method: 'POST',
        path: '/send',
        handler: async (ctx, request) => {
          const body = request.body as { to: string, list?: string, subject: string, text: string }
          return sendBulkEmail(ctx, { list: body.list ?? 'launch', to: body.to, subject: body.subject, text: body.text, unsubscribeUrl: routeUrl(ctx, '/unsubscribe') })
        }
      }
    ]
  }
})

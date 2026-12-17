import * as z from 'zod'
import { ListQuery } from '../../../../kernel/common.ts'
import { EmailSubject } from '../../../../modules/email/email/shared/index.ts'
import { LanguageCode } from '../../../../modules/settings/settings/shared/index.ts'

/*
 * The mailing lists (decision 0013 point 24, batch C4 of 0002; a business part since decision 0002 point 21.12, keyed to
 * contacts): a module's lists, double opt-in with proof of consent,
 * one-click unsubscribe and suppression per list. Experimental in the SDK until a second, different module uses them.
 */

/** A list's key inside its module: lower case letters, digits and hyphens. */
export const BulkListKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'A list key: lower case letters, digits and hyphens')

/** A link into the module's own public route: https, or http on this machine while developing. SHADE adds `token` to it. */
export const BulkLinkBase = z.url().max(500).refine((value) => {
  const url = new URL(value)
  return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
}, 'An https address (http only on localhost)')

/** The marker the confirmation text must hold: SHADE puts the personal confirmation link there. */
export const CONFIRM_URL_PLACEHOLDER = '{confirmUrl}'

export const RequestBulkSubscriptionInput = z.strictObject({
  list: BulkListKey,
  address: z.email().max(254),
  /** The consent text exactly as the person saw it; kept as the proof of what they agreed to. */
  consentText: z.string().trim().min(1).max(2000),
  /** Where they signed up (a form's path); kept with the proof. */
  source: z.string().trim().max(200).optional(),
  /** The module's public confirm route; SHADE adds `?token=…`. */
  confirmUrl: BulkLinkBase,
  /** The confirmation mail: plain text that holds `{confirmUrl}`. */
  subject: EmailSubject,
  text: z.string().max(5000).refine(text => text.includes(CONFIRM_URL_PLACEHOLDER), `The text must contain ${CONFIRM_URL_PLACEHOLDER}`)
})
export type RequestBulkSubscriptionInput = z.input<typeof RequestBulkSubscriptionInput>

/**
 * What a sign-up did. `sent`: a confirmation mail went out; `already`: confirmed before; `cooldown`: one went out less
 * than an hour ago; `blocked`: the address is blocked (bounce, complaint, an admin's block); `limited`: the module asked
 * for too many confirmations this hour. A public route answers the visitor the same whatever this says.
 */
export type RequestBulkSubscriptionResult = { status: 'sent' | 'already' | 'cooldown' | 'blocked' | 'limited' }

export const BulkTokenInput = z.strictObject({ token: z.string().min(20).max(100) })

export const UnsubscribeBulkInput = BulkTokenInput.extend({
  /** `one-click`: the mail program's POST (RFC 8058); `link`: the person followed the link and pressed the button. */
  via: z.enum(['one-click', 'link']).default('link')
})
export type UnsubscribeBulkInput = z.input<typeof UnsubscribeBulkInput>

/** A subscription a token opened, with the person's contact (for the module's own rows, `contactReference`). */
export interface BulkSubscriptionRef { list: string, address: string, contactId: string }

export const SendBulkEmailInput = z.strictObject({
  list: BulkListKey,
  /** One subscriber per message: each has their own unsubscribe link. */
  to: z.email().max(254),
  subject: EmailSubject,
  text: z.string().max(100_000),
  /** The module's public unsubscribe route; SHADE adds `?token=…`, puts it in the headers and in the footer. */
  unsubscribeUrl: BulkLinkBase,
  /** The language of the footer SHADE adds: any content language; one without a footer text shows the site's default language's, else English. The site's default language when left out. */
  language: LanguageCode.optional()
})
export type SendBulkEmailInput = z.input<typeof SendBulkEmailInput>

/** `not-subscribed`: no confirmed subscription; `suppressed`: the address is blocked; `limited`: the module's day's bulk cap is reached. */
export type SendBulkEmailResult = { sent: true } | { sent: false, reason: 'not-subscribed' | 'suppressed' | 'limited' }

export const ImportBulkSubscribersInput = z.strictObject({
  list: BulkListKey,
  /** At most 1000 a call. */
  addresses: z.array(z.email().max(254)).min(1).max(1000),
  /** The consent text the people agreed to where they signed up; kept as the proof. */
  consentText: z.string().trim().min(1).max(2000),
  /** Where they agreed (the tool the list comes from); kept with the proof. */
  source: z.string().trim().min(1).max(200),
  /** When they agreed, if known (ISO); otherwise now. Never in the future. */
  confirmedAt: z.iso.datetime({ offset: true }).refine(value => new Date(value).getTime() <= Date.now(), 'Not in the future').optional()
})
export type ImportBulkSubscribersInput = z.input<typeof ImportBulkSubscribersInput>

/** How many addresses an import added and why the others were not: counts only, never which. */
export interface ImportBulkSubscribersResult { imported: number, already: number, left: number, blocked: number, objected: number }

/*
 * The Lists screen (a follow-up to C4, 18 November 2026): every module's lists with who is on them, and each module's
 * bulk mail against its cap. Admins only (`private.read`): it shows addresses.
 */

/** How a subscriber stands, as the screen shows it: `suppressed` is a bounce, a complaint, or a block that stands now. */
export const BulkSubscriberStatus = z.enum(['subscribed', 'pending', 'unsubscribed', 'suppressed'])
export type BulkSubscriberStatus = z.infer<typeof BulkSubscriberStatus>

/** One list and how many stand each way. */
export interface BulkListView { plugin: string, list: string, subscribed: number, pending: number, unsubscribed: number, suppressed: number }

/** One module's bulk mail in the last 24 hours, against its cap. */
export interface BulkModuleSendsView { plugin: string, sent: number, cap: number }

export interface BulkListsView {
  lists: BulkListView[]
  plugins: BulkModuleSendsView[]
  /** Erased people's objections kept as keyed hashes: they belong to no list any more. */
  objections: number
}

export const BulkSubscribersQuery = ListQuery.pick({ page: true, perPage: true }).extend({
  status: BulkSubscriberStatus.optional()
})

export interface BulkSubscriberView {
  id: string
  /** The person's contact (the People screen). */
  contactId: string
  address: string
  status: BulkSubscriberStatus
  /** Where they signed up, as the module names it. */
  source: string | null
  requestedAt: string
  confirmedAt: string | null
  /** When they left or were suppressed for a bounce or a complaint. */
  endedAt: string | null
  /** `one-click`, `link`, `bounce` or `complaint`. */
  endedBy: string | null
}

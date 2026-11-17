import * as z from 'zod'
import { EmailSubject } from './email.ts'

/*
 * Bulk mail rules (decision 0010 point 31, batch C4 of 0049): a plugin's lists, double opt-in with proof of consent,
 * one-click unsubscribe and suppression per list. Experimental in the SDK until a second, different plugin uses them.
 */

/** A list's key inside its plugin: lower case letters, digits and hyphens. */
export const BulkListKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'A list key: lower case letters, digits and hyphens')

/** A link into the plugin's own public route: https, or http on this machine while developing. SHADE adds `token` to it. */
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
  /** The plugin's public confirm route; SHADE adds `?token=…`. */
  confirmUrl: BulkLinkBase,
  /** The confirmation mail: plain text that holds `{confirmUrl}`. */
  subject: EmailSubject,
  text: z.string().max(5000).refine(text => text.includes(CONFIRM_URL_PLACEHOLDER), `The text must contain ${CONFIRM_URL_PLACEHOLDER}`)
})
export type RequestBulkSubscriptionInput = z.input<typeof RequestBulkSubscriptionInput>

/**
 * What a sign-up did. `sent`: a confirmation mail went out; `already`: confirmed before; `cooldown`: one went out less
 * than an hour ago; `blocked`: the address is blocked (bounce, complaint, an admin's block); `limited`: the plugin asked
 * for too many confirmations this hour. A public route answers the visitor the same whatever this says.
 */
export type RequestBulkSubscriptionResult = { status: 'sent' | 'already' | 'cooldown' | 'blocked' | 'limited' }

export const BulkTokenInput = z.strictObject({ token: z.string().min(20).max(100) })

export const UnsubscribeBulkInput = BulkTokenInput.extend({
  /** `one-click`: the mail program's POST (RFC 8058); `link`: the person followed the link and pressed the button. */
  via: z.enum(['one-click', 'link']).default('link')
})
export type UnsubscribeBulkInput = z.input<typeof UnsubscribeBulkInput>

/** A subscription a token opened. */
export interface BulkSubscriptionRef { list: string, address: string }

export const SendBulkEmailInput = z.strictObject({
  list: BulkListKey,
  /** One subscriber per message: each has their own unsubscribe link. */
  to: z.email().max(254),
  subject: EmailSubject,
  text: z.string().max(100_000),
  /** The plugin's public unsubscribe route; SHADE adds `?token=…`, puts it in the headers and in the footer. */
  unsubscribeUrl: BulkLinkBase,
  /** The language of the footer SHADE adds. */
  language: z.enum(['en', 'nl']).default('en')
})
export type SendBulkEmailInput = z.input<typeof SendBulkEmailInput>

/** `not-subscribed`: no confirmed subscription; `suppressed`: the address is blocked; `limited`: the plugin's day's bulk cap is reached. */
export type SendBulkEmailResult = { sent: true } | { sent: false, reason: 'not-subscribed' | 'suppressed' | 'limited' }

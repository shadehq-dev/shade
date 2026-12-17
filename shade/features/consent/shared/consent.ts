import * as z from 'zod'
// The published consent category's shape is the public site data's (content delivery's front door, RS9e): what the
// site gets is what delivery publishes, and consent fills it in.
import { ConsentCookie, type PublishedConsentCategory } from '../../../modules/delivery/content-delivery/shared/index.ts'

export type { PublishedConsentCategory }

/*
 * Consent (decision 0017). SHADE's own parts need no consent: analytics set no cookies and store nothing
 * about a visitor, and the visitor-account cookie is needed for signing in. Modules that add something needing
 * consent (an embedded map or video, a marketing pixel) declare a category; the site shows its consent banner only
 * while at least one switched-on module has one.
 */

/**
 * A text visitors read, as a key into the declaring module's locale files (`locales/<language>.json`, batch ES2):
 * `consent.maps.label`. Letters, digits, `.`, `-` and `_`.
 */
export const ConsentMessageKey = z.string().min(1).max(200).regex(/^[A-Za-z0-9._-]+$/)

/**
 * An outside host a category loads from: `https://` and a host name, as the module's site `allowedSources` name it
 * (`ContentSource`, `modules/content/entries/shared/content-sources.ts`); each must be one of them.
 */
export const ConsentHost = z.string().max(200).regex(/^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/)

/**
 * What a module declares in its manifest (`consent.categories`, decisions 0017 point 6 and 0002 point 9.3): what the
 * visitor is asked, why, which outside hosts it loads from, which cookies it sets and for how long, where the outside
 * party's privacy statement is (required once it names hosts), and whether each choice needs a receipt kept as proof.
 */
export const ConsentCategory = z.object({
  /** Unique within the module; the site sees `<module>.<key>`. */
  key: z.string().regex(/^[a-z][a-z0-9-]*$/),
  /** What the visitor is asked: keys of texts in the module's locale files, each in `en.json` at least. */
  label: ConsentMessageKey,
  description: ConsentMessageKey,
  /** Why it is needed: what the visitor gets or what is done with it. */
  purpose: ConsentMessageKey,
  hosts: z.array(ConsentHost).max(20).default([]),
  cookies: z.array(ConsentCookie).max(50).default([]),
  /** The outside party's privacy statement; required when `hosts` is not empty. */
  privacyUrl: z.url({ protocol: /^https$/ }).max(500).optional(),
  /** Whether each visitor's choice needs a receipt kept as proof (built with batch B3d). */
  needsProof: z.boolean().default(false)
}).strict().refine(category => category.hosts.length === 0 || !!category.privacyUrl, { message: 'A category that loads from outside hosts names their privacy statement (privacyUrl)', params: { key: 'common.errors.consentPrivacyUrl' }, path: ['privacyUrl'] })
export type ConsentCategory = z.input<typeof ConsentCategory>

/**
 * Why a module's site parts need no consent (`consent.exempt`): a head part that sets no cookie and sends nothing
 * about the visitor elsewhere. Shown to admins as written, on the consent screen, the Modules page and the approval.
 */
export const ConsentExemption = z.object({ reason: z.string().trim().min(10).max(300) }).strict()
export type ConsentExemption = z.infer<typeof ConsentExemption>

/**
 * Consent given on a form (a consent checkbox, the shop's terms): what the visitor ticked, as the text the box said,
 * sent by the site when the box is ticked (known issue 2.8).
 */
export const ConsentText = z.string().trim().min(1).max(300)

/** Consent as kept on a record (a form submission, a message, an appointment, an order): the text and when. */
export const GivenConsent = z.object({ text: z.string(), at: z.string() })
export type GivenConsent = z.infer<typeof GivenConsent>

/** One category of a choice as the visitor's browser sends it: its key, the version asked about, and whether allowed. */
export const ConsentReceiptChoice = z.object({ key: z.string().min(1).max(120), version: z.string().regex(/^[0-9a-f]{16}$/), granted: z.boolean() }).strict()

/**
 * A choice's receipt as the banner sends it (decision 0017 point 6): the random id its browser keeps with the choice,
 * the banner configuration it answered, and each category asked. Nothing else: no address, browser or page.
 */
export const ConsentReceiptInput = z.object({
  receiptId: z.uuid(),
  configuration: z.uuid(),
  choices: z.array(ConsentReceiptChoice).min(1).max(100)
}).strict()
export type ConsentReceiptInput = z.infer<typeof ConsentReceiptInput>

/** A receipt as admins and the person see it. */
export interface ConsentReceiptView {
  receiptId: string
  configurationId: string
  choices: { key: string, version: string, granted: boolean }[]
  signedIn: boolean
  createdAt: string
}

/** A logged banner configuration as admins see it. */
export interface ConsentConfigurationView {
  id: string
  categories: { key: string, version: string, [field: string]: unknown }[]
  shadeVersion: string
  liveFrom: string
  liveTo: string | null
}

/** An admin's lookup of a visitor's receipts, by the id the banner's settings showed them. */
export const ConsentReceiptLookup = z.object({ receiptId: z.uuid() }).strict()

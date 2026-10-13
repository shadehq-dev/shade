import * as z from 'zod'

/*
 * Consent (decisions 0019 and 0027). SHADE's own parts need no consent: analytics set no cookies and store nothing
 * about a visitor, and the visitor-account cookie is needed for signing in. Plugins that add something needing
 * consent (an embedded map or video, a marketing pixel) declare a category; the site shows its consent banner only
 * while at least one switched-on plugin has one.
 */

/** A text in the site's two languages; Dutch for Dutch pages, English otherwise. */
export const SiteText = z.object({ nl: z.string().min(1).max(500), en: z.string().min(1).max(500) })
export type SiteText = z.infer<typeof SiteText>

/** What a plugin declares in its manifest (`consent.categories`). */
export const ConsentCategory = z.object({
  /** Unique within the plugin; the site sees `<plugin>.<key>`. */
  key: z.string().regex(/^[a-z][a-z0-9-]*$/),
  label: SiteText,
  description: SiteText
})
export type ConsentCategory = z.infer<typeof ConsentCategory>

/** A category as the site gets it: in the page's language. */
export const PublicConsentCategory = z.object({
  key: z.string(),
  label: z.string(),
  description: z.string()
})
export type PublicConsentCategory = z.infer<typeof PublicConsentCategory>

/** The text for a page language. */
export function siteText(text: SiteText, locale: string): string {
  return locale.toLowerCase().startsWith('nl') ? text.nl : text.en
}

/**
 * Consent given on a form (a consent checkbox, the shop's terms): what the visitor ticked, as the text the box said,
 * sent by the site when the box is ticked (known issue 2.8).
 */
export const ConsentText = z.string().trim().min(1).max(300)

/** Consent as kept on a record (a form submission, a message, an appointment, an order): the text and when. */
export const GivenConsent = z.object({ text: z.string(), at: z.string() })
export type GivenConsent = z.infer<typeof GivenConsent>

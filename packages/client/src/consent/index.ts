/**
 * `@shadestack/client/consent`: the consent banner for every framework (decision 0018 point 6), framework-free.
 * - `consentBannerHtml(categories, words)`: the banner's markup, which the Astro, Next, Nuxt and SvelteKit wrappers
 *   put in a `<div class="shade-consent-root">`; `consentSettingsLinkHtml(words)` the footer's settings link. The words
 *   are the site data's `words.consent`, in the page's language (core's language files): the banner says what it's given.
 * - `consentEmbedHtml(embed, categories, words)`: an outside player or map behind its category's consent, for a page
 *   written by hand (the same markup as the `shade:embed` widget), in the site data's `words.embed`.
 * - `startConsent()`: everything it does in the browser (the stored choice, the buttons, activating what was allowed,
 *   withdrawal, `window.shadeConsent`).
 * - `@shadestack/client/consent.css`: its styles. `@shadestack/client/consent/conformance`: the fixture every wrapper is
 *   held to.
 * - The store (`readChoice`, `makeChoice`) and the cookie helpers, for tests and a frontend's own banner code.
 */
export { CONSENT_ROOT_CLASS, consentBannerData, consentBannerHtml, consentSettingsLinkHtml, type ConsentBannerData, type ConsentBannerOptions, type ConsentWords } from './banner.ts'
export { cookiesToExpire, expiringAssignments, type DeclaredCookie } from './cookies.ts'
export { consentEmbedHtml, EMBED_FRAME_ATTRIBUTES, embedOrigin, type ConsentEmbed, type EmbedWords } from './embed.ts'
export { startConsent, type ShadeConsent } from './runtime.ts'
export type { PublishedConsentCategory } from '@shadestack/core/schema'
export { CONSENT_STORAGE_KEY, makeChoice, readChoice, receiptBody, withdrawnKeys, type ConsentCategoryVersion, type ConsentChoice } from './store.ts'

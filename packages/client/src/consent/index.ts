/**
 * `@shadestack/client/consent`: the consent banner for every framework (decision 0018 point 6), framework-free.
 * - `consentBannerHtml(categories, locale)`: the banner's markup, which the Astro, Next, Nuxt and SvelteKit wrappers
 *   put in a `<div class="shade-consent-root">`; `consentSettingsLinkHtml(locale)` the footer's settings link.
 * - `startConsent()`: everything it does in the browser (the stored choice, the buttons, activating what was allowed,
 *   withdrawal, `window.shadeConsent`).
 * - `@shadestack/client/consent.css`: its styles. `@shadestack/client/consent/conformance`: the fixture every wrapper is
 *   held to.
 * - The store (`readChoice`, `makeChoice`) and the cookie helpers, for tests and a frontend's own banner code.
 */
export { CONSENT_ROOT_CLASS, consentBannerData, consentBannerHtml, consentSettingsLinkHtml, consentWords, type ConsentBannerData } from './banner.ts'
export { cookiesToExpire, expiringAssignments, type DeclaredCookie } from './cookies.ts'
export { startConsent, type ShadeConsent } from './runtime.ts'
export type { PublishedConsentCategory } from '@shadestack/core/schema'
export { CONSENT_STORAGE_KEY, makeChoice, readChoice, withdrawnKeys, type ConsentCategoryVersion, type ConsentChoice } from './store.ts'

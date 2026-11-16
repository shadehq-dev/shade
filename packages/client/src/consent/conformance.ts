import type { PublishedConsentCategory } from '@shadestack/core/schema'
import { consentBannerHtml, consentSettingsLinkHtml, CONSENT_ROOT_CLASS } from './banner.ts'

/*
 * The consent banner's conformance fixture (decision 0018 point 6): the categories and language every framework's
 * `ConsentBanner` and `ConsentSettingsLink` are rendered with in their tests, and the HTML each must give, compared
 * after `normalizeHtml` (`@shadestack/render/conformance`). Two categories, one with every field and characters that
 * must be escaped, so a wrapper that writes the markup in another way fails.
 */

export const CONSENT_FIXTURE_CATEGORIES: PublishedConsentCategory[] = [
  {
    key: 'videos.player',
    label: 'Video\'s & clips',
    description: 'Video\'s van <Example> laden.',
    purpose: 'De video op de pagina afspelen.',
    hosts: ['https://player.example.org', 'https://*.cdn.example.org'],
    cookies: [{ name: 'vid_*', firstParty: false, duration: { days: 180 } }, { name: 'shade_vid', firstParty: true, duration: 'session' }],
    privacyUrl: 'https://player.example.org/privacy?lang="nl"',
    needsProof: false,
    head: true,
    version: '0123456789abcdef'
  },
  {
    key: 'maps.embed',
    label: 'Kaarten',
    description: 'Een kaart tonen.',
    purpose: 'De route naar de winkel laten zien.',
    hosts: [],
    cookies: [],
    privacyUrl: null,
    needsProof: true,
    head: false,
    version: 'fedcba9876543210'
  }
]

export const CONSENT_FIXTURE_LOCALE = 'nl'

/** What the site gives the banner for receipts: one category (`maps.embed`) needs proof. */
export const CONSENT_FIXTURE_OPTIONS = { configuration: '00000000-0000-4000-8000-0000000000c1', userApiUrl: 'https://api.example.org/' }

/** What a `ConsentBanner` renders for the fixture: its root element with the banner's HTML inside. */
export const CONSENT_FIXTURE_BANNER = `<div class="${CONSENT_ROOT_CLASS}">${consentBannerHtml(CONSENT_FIXTURE_CATEGORIES, CONSENT_FIXTURE_LOCALE, CONSENT_FIXTURE_OPTIONS)}</div>`

/** What a `ConsentSettingsLink` renders in the fixture's language. */
export const CONSENT_FIXTURE_SETTINGS_LINK = consentSettingsLinkHtml(CONSENT_FIXTURE_LOCALE)

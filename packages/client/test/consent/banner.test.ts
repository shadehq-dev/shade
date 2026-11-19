import { describe, expect, it } from 'vitest'
import { consentBannerData, consentBannerHtml, consentSettingsLinkHtml } from '../../src/consent/banner.ts'
import { CONSENT_FIXTURE_BANNER, CONSENT_FIXTURE_CATEGORIES, CONSENT_FIXTURE_SETTINGS_LINK, CONSENT_FIXTURE_WORDS } from '../../src/consent/conformance.ts'

// The site data's words in German: what a `de.json` in core gives (batch ES2b).
const words = CONSENT_FIXTURE_WORDS

describe('the consent banner\'s markup (decision 0018 point 6)', () => {
  const html = consentBannerHtml(CONSENT_FIXTURE_CATEGORIES, words)

  it('says the words it is given: the conformance fixture every framework is held to is German', () => {
    expect(CONSENT_FIXTURE_BANNER).toContain('<h2 id="shade-consent-title" class="shade-consent__title">Ihre Privatsphäre</h2>')
    expect(CONSENT_FIXTURE_BANNER).toContain('data-consent-action="necessary">Nur notwendige</button>')
    expect(CONSENT_FIXTURE_SETTINGS_LINK).toContain('>Datenschutzeinstellungen<')
  })

  it('starts hidden with nothing ticked, and offers three buttons that look the same', () => {
    expect(html).toMatch(/^<section class="shade-consent" aria-labelledby="shade-consent-title" data-shade-consent-data="[^"]+" hidden>/)
    expect(html).not.toContain('checked')
    const buttons = [...html.matchAll(/<button type="button" class="([^"]+)" data-consent-action="(\w+)">/g)].map(([, cls, action]) => [cls, action])
    expect(buttons).toEqual([['shade-consent__button', 'necessary'], ['shade-consent__button', 'save'], ['shade-consent__button', 'all']])
  })

  it('says why, where from, which cookies for how long and the privacy statement, escaped', () => {
    expect(html).toContain('<strong>Video\'s &amp; clips</strong>')
    expect(html).toContain('Video\'s van &lt;Example&gt; laden.')
    expect(html).toContain('<strong>Warum:</strong> De video op de pagina afspelen.')
    expect(html).toContain('<li>player.example.org</li><li>*.cdn.example.org</li>')
    expect(html).toContain('<li><code>vid_*</code>, von einem anderen Anbieter, 180 Tage</li><li><code>shade_vid</code>, von dieser Website, bis Sie den Browser schließen</li>')
    expect(html).toContain('<a href="https://player.example.org/privacy?lang=&quot;nl&quot;" rel="noopener noreferrer" target="_blank">Datenschutzerklärung</a>')
    // A category without hosts, cookies or a statement says only why.
    expect(html).toContain('<summary>Mehr über Kaarten</summary><p><strong>Warum:</strong> De route naar de winkel laten zien.</p></details>')
    // One day is its own word; the words are text, escaped like the rest.
    const oneDay = [{ ...CONSENT_FIXTURE_CATEGORIES[0]!, cookies: [{ name: 'a', firstParty: true, duration: { days: 1 } }] }]
    expect(consentBannerHtml(oneDay, words)).toContain('<li><code>a</code>, von dieser Website, 1 Tag</li>')
    expect(consentBannerHtml(CONSENT_FIXTURE_CATEGORIES, { ...words, title: '<i>Privacy</i>', more: 'About {label} & more' })).toContain('>&lt;i&gt;Privacy&lt;/i&gt;<')
    expect(consentBannerHtml(CONSENT_FIXTURE_CATEGORIES, { ...words, more: 'About {label} & more' })).toContain('<summary>About Kaarten &amp; more</summary>')
  })

  it('carries each category\'s key, version and declared cookies for the runtime', () => {
    expect(consentBannerData(CONSENT_FIXTURE_CATEGORIES)).toEqual({ categories: [
      { key: 'videos.player', version: '0123456789abcdef', cookies: [{ name: 'vid_*', firstParty: false }, { name: 'shade_vid', firstParty: true }], hosts: ['https://player.example.org', 'https://*.cdn.example.org'] },
      { key: 'maps.embed', version: 'fedcba9876543210', cookies: [], hosts: [] }
    ], receipts: null })
  })

  it('sends receipts and shows the choice\'s reference only where a category needs proof and the site gave where to (decision 0018 point 6)', () => {
    const options = { configuration: '00000000-0000-4000-8000-0000000000c1', accountApiUrl: 'https://api.example.org/' }
    expect(consentBannerData(CONSENT_FIXTURE_CATEGORIES, options).receipts).toEqual({ url: 'https://api.example.org/api/v1/account/consent-receipt', configuration: options.configuration })
    expect(consentBannerHtml(CONSENT_FIXTURE_CATEGORIES, words, options)).toContain('<p class="shade-consent__receipt" data-consent-receipt hidden>Kennung Ihrer Wahl: <code></code></p>')
    // No category needs proof, or no configuration or address: no receipts, no reference.
    const plain = CONSENT_FIXTURE_CATEGORIES.map(category => ({ ...category, needsProof: false }))
    expect(consentBannerData(plain, options).receipts).toBeNull()
    expect(consentBannerData(CONSENT_FIXTURE_CATEGORIES, { accountApiUrl: options.accountApiUrl }).receipts).toBeNull()
    expect(consentBannerHtml(plain, words, options)).not.toContain('data-consent-receipt')
  })

  it('renders nothing without categories, and a hidden settings link in the words given', () => {
    expect(consentBannerHtml([], words)).toBe('')
    expect(consentSettingsLinkHtml(words)).toBe('<button type="button" class="shade-consent-settings" data-shade-consent-settings hidden>Datenschutzeinstellungen</button>')
  })
})

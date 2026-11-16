import { describe, expect, it } from 'vitest'
import { consentBannerData, consentBannerHtml, consentSettingsLinkHtml } from '../../src/consent/banner.ts'
import { CONSENT_FIXTURE_CATEGORIES } from '../../src/consent/conformance.ts'

describe('the consent banner\'s markup (decision 0018 point 6)', () => {
  const html = consentBannerHtml(CONSENT_FIXTURE_CATEGORIES, 'nl')

  it('starts hidden with nothing ticked, and offers three buttons that look the same', () => {
    expect(html).toMatch(/^<section class="shade-consent" aria-labelledby="shade-consent-title" data-shade-consent-data="[^"]+" hidden>/)
    expect(html).not.toContain('checked')
    const buttons = [...html.matchAll(/<button type="button" class="([^"]+)" data-consent-action="(\w+)">/g)].map(([, cls, action]) => [cls, action])
    expect(buttons).toEqual([['shade-consent__button', 'necessary'], ['shade-consent__button', 'save'], ['shade-consent__button', 'all']])
  })

  it('says why, where from, which cookies for how long and the privacy statement, escaped', () => {
    expect(html).toContain('<strong>Video\'s &amp; clips</strong>')
    expect(html).toContain('Video\'s van &lt;Example&gt; laden.')
    expect(html).toContain('<strong>Waarom:</strong> De video op de pagina afspelen.')
    expect(html).toContain('<li>player.example.org</li><li>*.cdn.example.org</li>')
    expect(html).toContain('<li><code>vid_*</code>, van een andere partij, 180 dagen</li><li><code>shade_vid</code>, van deze site, tot je de browser sluit</li>')
    expect(html).toContain('<a href="https://player.example.org/privacy?lang=&quot;nl&quot;" rel="noopener noreferrer" target="_blank">Privacyverklaring</a>')
    // A category without hosts, cookies or a statement says only why.
    expect(html).toContain('<summary>Meer over Kaarten</summary><p><strong>Waarom:</strong> De route naar de winkel laten zien.</p></details>')
    expect(consentBannerHtml(CONSENT_FIXTURE_CATEGORIES, 'en')).toContain('<summary>More about Kaarten</summary><p><strong>Why:</strong>')
  })

  it('carries each category\'s key, version and declared cookies for the runtime', () => {
    expect(consentBannerData(CONSENT_FIXTURE_CATEGORIES)).toEqual({ categories: [
      { key: 'videos.player', version: '0123456789abcdef', cookies: [{ name: 'vid_*', firstParty: false }, { name: 'shade_vid', firstParty: true }], hosts: ['https://player.example.org', 'https://*.cdn.example.org'] },
      { key: 'maps.embed', version: 'fedcba9876543210', cookies: [], hosts: [] }
    ], receipts: null })
  })

  it('sends receipts and shows the choice\'s reference only where a category needs proof and the site gave where to (decision 0018 point 6)', () => {
    const options = { configuration: '00000000-0000-4000-8000-0000000000c1', userApiUrl: 'https://api.example.org/' }
    expect(consentBannerData(CONSENT_FIXTURE_CATEGORIES, options).receipts).toEqual({ url: 'https://api.example.org/api/v1/user/account/consent-receipt', configuration: options.configuration })
    expect(consentBannerHtml(CONSENT_FIXTURE_CATEGORIES, 'nl', options)).toContain('<p class="shade-consent__receipt" data-consent-receipt hidden>Kenmerk van je keuze: <code></code></p>')
    // No category needs proof, or no configuration or address: no receipts, no reference.
    const plain = CONSENT_FIXTURE_CATEGORIES.map(category => ({ ...category, needsProof: false }))
    expect(consentBannerData(plain, options).receipts).toBeNull()
    expect(consentBannerData(CONSENT_FIXTURE_CATEGORIES, { userApiUrl: options.userApiUrl }).receipts).toBeNull()
    expect(consentBannerHtml(plain, 'nl', options)).not.toContain('data-consent-receipt')
  })

  it('renders nothing without categories, and a hidden settings link in the page\'s language', () => {
    expect(consentBannerHtml([], 'nl')).toBe('')
    expect(consentSettingsLinkHtml('nl-BE')).toBe('<button type="button" class="shade-consent-settings" data-shade-consent-settings hidden>Privacy-instellingen</button>')
    expect(consentSettingsLinkHtml('en')).toContain('>Privacy settings<')
  })
})

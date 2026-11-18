import { experimental_AstroContainer as AstroContainer } from 'astro/container'
import { describe, expect, it } from 'vitest'
import { normalizeHtml } from '@shadestack/render/conformance'
import { CONSENT_FIXTURE_BANNER, CONSENT_FIXTURE_CATEGORIES, CONSENT_FIXTURE_WORDS, CONSENT_FIXTURE_OPTIONS, CONSENT_FIXTURE_SETTINGS_LINK } from '@shadestack/client/consent/conformance'
import ConsentBanner from '../../src/site/ConsentBanner.astro'
import ConsentGate from '../../src/site/ConsentGate.astro'
import ConsentSettingsLink from '../../src/site/ConsentSettingsLink.astro'

const container = await AstroContainer.create()

describe('the consent banner for Astro: the conformance fixture (decision 0018 point 6)', () => {
  it('renders the banner and the settings link as every framework does', async () => {
    expect(normalizeHtml(await container.renderToString(ConsentBanner, { props: { categories: CONSENT_FIXTURE_CATEGORIES, words: CONSENT_FIXTURE_WORDS, ...CONSENT_FIXTURE_OPTIONS } }))).toBe(normalizeHtml(CONSENT_FIXTURE_BANNER))
    expect(normalizeHtml(await container.renderToString(ConsentSettingsLink, { props: { words: CONSENT_FIXTURE_WORDS } }))).toBe(normalizeHtml(CONSENT_FIXTURE_SETTINGS_LINK))
  })

  it('renders nothing without categories', async () => {
    expect(normalizeHtml(await container.renderToString(ConsentBanner, { props: { categories: [], words: CONSENT_FIXTURE_WORDS } }))).toBe('')
  })

  it('renders a plugin\'s head part inert in a template until its category is allowed', async () => {
    const html = await container.renderToString(ConsentGate, { props: { category: 'videos.player' }, slots: { default: '<script>window.loaded = true</script>' } })
    expect(normalizeHtml(html)).toBe(normalizeHtml('<template data-shade-consent="videos.player"></template>'))
    expect(html).toContain('<template data-shade-consent="videos.player"><script>window.loaded = true</script></template>')
  })
})

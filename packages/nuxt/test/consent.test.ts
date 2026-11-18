import { renderToString } from '@vue/server-renderer'
import { describe, expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { normalizeHtml } from '@shadestack/render/conformance'
import { CONSENT_FIXTURE_BANNER, CONSENT_FIXTURE_CATEGORIES, CONSENT_FIXTURE_WORDS, CONSENT_FIXTURE_OPTIONS, CONSENT_FIXTURE_SETTINGS_LINK } from '@shadestack/client/consent/conformance'
import { ConsentBanner, ConsentSettingsLink } from '../src/consent.ts'

const render = (node: () => ReturnType<typeof h>) => renderToString(createSSRApp({ render: node }))

describe('the consent banner for Nuxt: the conformance fixture (decision 0018 point 6)', () => {
  it('renders the banner and the settings link as every framework does', async () => {
    expect(normalizeHtml(await render(() => h(ConsentBanner, { categories: CONSENT_FIXTURE_CATEGORIES, words: CONSENT_FIXTURE_WORDS, ...CONSENT_FIXTURE_OPTIONS })))).toBe(normalizeHtml(CONSENT_FIXTURE_BANNER))
    expect(normalizeHtml(await render(() => h(ConsentSettingsLink, { words: CONSENT_FIXTURE_WORDS })))).toBe(normalizeHtml(CONSENT_FIXTURE_SETTINGS_LINK))
  })

  it('renders nothing without categories', async () => {
    expect(normalizeHtml(await render(() => h(ConsentBanner, { categories: [], words: CONSENT_FIXTURE_WORDS })))).toBe('')
  })
})

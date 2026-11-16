import { render } from 'svelte/server'
import { describe, expect, it } from 'vitest'
import { normalizeHtml } from '@shadestack/render/conformance'
import { CONSENT_FIXTURE_BANNER, CONSENT_FIXTURE_CATEGORIES, CONSENT_FIXTURE_LOCALE, CONSENT_FIXTURE_OPTIONS, CONSENT_FIXTURE_SETTINGS_LINK } from '@shadestack/client/consent/conformance'
import ConsentBanner from '../src/ConsentBanner.svelte'
import ConsentSettingsLink from '../src/ConsentSettingsLink.svelte'

describe('the consent banner for SvelteKit: the conformance fixture (decision 0018 point 6)', () => {
  it('renders the banner and the settings link as every framework does', () => {
    expect(normalizeHtml(render(ConsentBanner, { props: { categories: CONSENT_FIXTURE_CATEGORIES, locale: CONSENT_FIXTURE_LOCALE, ...CONSENT_FIXTURE_OPTIONS } }).body)).toBe(normalizeHtml(CONSENT_FIXTURE_BANNER))
    expect(normalizeHtml(render(ConsentSettingsLink, { props: { locale: CONSENT_FIXTURE_LOCALE } }).body)).toBe(normalizeHtml(CONSENT_FIXTURE_SETTINGS_LINK))
  })

  it('renders nothing without categories', () => {
    expect(normalizeHtml(render(ConsentBanner, { props: { categories: [], locale: 'nl' } }).body)).toBe('')
  })
})

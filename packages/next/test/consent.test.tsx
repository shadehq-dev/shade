import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { normalizeHtml } from '@shadestack/render/conformance'
import { CONSENT_FIXTURE_BANNER, CONSENT_FIXTURE_CATEGORIES, CONSENT_FIXTURE_WORDS, CONSENT_FIXTURE_OPTIONS, CONSENT_FIXTURE_SETTINGS_LINK } from '@shadestack/client/consent/conformance'
import { ConsentBanner, ConsentSettingsLink } from '../src/consent.tsx'

describe('the consent banner for Next.js: the conformance fixture (decision 0018 point 6)', () => {
  it('renders the banner and the settings link as every framework does', () => {
    expect(normalizeHtml(renderToStaticMarkup(<ConsentBanner categories={CONSENT_FIXTURE_CATEGORIES} words={CONSENT_FIXTURE_WORDS} {...CONSENT_FIXTURE_OPTIONS} />))).toBe(normalizeHtml(CONSENT_FIXTURE_BANNER))
    expect(normalizeHtml(renderToStaticMarkup(<ConsentSettingsLink words={CONSENT_FIXTURE_WORDS} />))).toBe(normalizeHtml(CONSENT_FIXTURE_SETTINGS_LINK))
  })

  it('renders nothing without categories', () => {
    expect(renderToStaticMarkup(<ConsentBanner categories={[]} words={CONSENT_FIXTURE_WORDS} />)).toBe('')
  })
})

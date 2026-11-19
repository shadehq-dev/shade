'use client'

import { createElement, useEffect, useMemo, type ReactNode } from 'react'
import { consentBannerHtml, CONSENT_ROOT_CLASS, startConsent, type ConsentWords, type PublishedConsentCategory } from '@shadestack/client/consent'

/*
 * The consent banner (decision 0018 point 6) for a Next.js site: the markup of `@shadestack/client/consent`, the same in
 * every framework (its conformance fixture holds this to it), with its runtime started once mounted. Put
 * `<ConsentBanner categories={site.consent} words={site.words.consent} />` in the root layout (nothing renders
 * without categories) and `<ConsentSettingsLink words={site.words.consent} />` in the footer; import `@shadestack/client/consent.css` once.
 */

/**
 * The banner for these categories in the page's language; nothing without categories. Give it the site data's
 * `consentConfiguration` and the account API's address, so a choice needing proof is sent as a receipt.
 */
export function ConsentBanner({ categories, words, configuration, accountApiUrl }: { categories: PublishedConsentCategory[], words: ConsentWords, configuration?: string | null, accountApiUrl?: string }): ReactNode {
  const html = useMemo(() => consentBannerHtml(categories, words, { configuration, ...(accountApiUrl ? { accountApiUrl } : {}) }), [categories, words, configuration, accountApiUrl])
  useEffect(() => {
    startConsent()
  }, [])
  return html ? createElement('div', { className: CONSENT_ROOT_CLASS, dangerouslySetInnerHTML: { __html: html } }) : null
}

/** The footer's link that reopens the banner, hidden until the banner's runtime finds a banner on the page. */
export function ConsentSettingsLink({ words }: { words: ConsentWords }): ReactNode {
  return createElement('button', { 'type': 'button', 'className': 'shade-consent-settings', 'data-shade-consent-settings': '', 'hidden': true }, words.settings)
}

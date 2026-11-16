'use client'

import { createElement, useEffect, useMemo, type ReactNode } from 'react'
import { consentBannerHtml, consentWords, CONSENT_ROOT_CLASS, startConsent, type PublishedConsentCategory } from '@shadestack/client/consent'

/*
 * The consent banner (decision 0018 point 6) for a Next.js site: the markup of `@shadestack/client/consent`, the same in
 * every framework (its conformance fixture holds this to it), with its runtime started once mounted. Put
 * `<ConsentBanner categories={site.consent} locale={locale} />` in the root layout (nothing renders without
 * categories) and `<ConsentSettingsLink locale={locale} />` in the footer; import `@shadestack/client/consent.css` once.
 */

/**
 * The banner for these categories in the page's language; nothing without categories. Give it the site data's
 * `consentConfiguration` and the user API's address, so a choice needing proof is sent as a receipt.
 */
export function ConsentBanner({ categories, locale, configuration, userApiUrl }: { categories: PublishedConsentCategory[], locale: string, configuration?: string | null, userApiUrl?: string }): ReactNode {
  const html = useMemo(() => consentBannerHtml(categories, locale, { configuration, ...(userApiUrl ? { userApiUrl } : {}) }), [categories, locale, configuration, userApiUrl])
  useEffect(() => {
    startConsent()
  }, [])
  return html ? createElement('div', { className: CONSENT_ROOT_CLASS, dangerouslySetInnerHTML: { __html: html } }) : null
}

/** The footer's link that reopens the banner, hidden until the banner's runtime finds a banner on the page. */
export function ConsentSettingsLink({ locale }: { locale: string }): ReactNode {
  return createElement('button', { 'type': 'button', 'className': 'shade-consent-settings', 'data-shade-consent-settings': '', 'hidden': true }, consentWords(locale).settings)
}

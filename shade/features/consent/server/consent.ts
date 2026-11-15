import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import { siteText, type PublishedConsentCategory } from '../shared/consent.ts'
import { consentCategoryVersion, pluginConsentCategories } from './manifest.ts'

/** A category without the registry's `head` flag: what the plugin declared, which the version hashes. */
const withoutHead = ({ head: _head, ...category }: { head: boolean } & Parameters<typeof consentCategoryVersion>[0]) => category

/**
 * The consent categories of the plugins that are on, in a page's language, for the site's banner (decision 0018).
 * Empty when nothing needs consent: the site then shows no banner.
 */
export function publicConsentCategories(locale: string): PublishedConsentCategory[] {
  return [...pluginConsentCategories()]
    .filter(([plugin]) => isPluginOn(plugin))
    .flatMap(([, categories]) => categories.map(category => ({
      key: category.key,
      label: siteText(category.label, locale),
      description: siteText(category.description, locale),
      purpose: siteText(category.purpose, locale),
      hosts: category.hosts,
      cookies: category.cookies,
      privacyUrl: category.privacyUrl ?? null,
      needsProof: category.needsProof,
      head: category.head,
      version: consentCategoryVersion({ ...withoutHead(category), key: category.key.slice(category.key.indexOf('.') + 1) })
    })))
}

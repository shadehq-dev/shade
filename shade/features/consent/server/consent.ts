import { isPluginOn } from '../../../platform/plugins/switch'
import { siteText, type PublicConsentCategory } from '../shared/consent'
import { pluginConsentCategories } from './plugin-slot'

/**
 * The consent categories of the plugins that are on, in a page's language, for the site's banner (decision 0027).
 * Empty when nothing needs consent: the site then shows no banner.
 */
export function publicConsentCategories(locale: string): PublicConsentCategory[] {
  return [...pluginConsentCategories()]
    .filter(([plugin]) => isPluginOn(plugin))
    .flatMap(([plugin, categories]) => categories.map(category => ({
      key: `${plugin}.${category.key}`,
      label: siteText(category.label, locale),
      description: siteText(category.description, locale)
    })))
}

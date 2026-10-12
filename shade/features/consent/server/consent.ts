import { catalogPlugins } from '../../../platform/plugins/loader'
import { isPluginOn } from '../../../platform/plugins/switch'
import { siteText, type PublicConsentCategory } from '../shared/consent'

/**
 * The consent categories of the plugins that are on, in a page's language, for the site's banner (decision 0027).
 * Empty when nothing needs consent: the site then shows no banner.
 */
export function publicConsentCategories(locale: string): PublicConsentCategory[] {
  return catalogPlugins()
    .filter(plugin => isPluginOn(plugin.name))
    .flatMap(plugin => (plugin.consent?.categories ?? []).map(category => ({
      key: `${plugin.name}.${category.key}`,
      label: siteText(category.label, locale),
      description: siteText(category.description, locale)
    })))
}

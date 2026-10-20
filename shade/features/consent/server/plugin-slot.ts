import { pluginKey } from '../../../platform/plugins/names'
import { registerPluginSlot } from '../../../platform/plugins/slots'
import { ConsentCategory } from '../shared/consent'

declare module '../../../platform/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * What the plugin's site parts need the visitor's consent for (decision 0018): an embedded map, a video, a
     * tracking pixel. While a plugin with categories is on, the site shows its consent banner; the plugin's scripts
     * check `window.shadeConsent.has('<plugin>.<key>')` and listen for the `shade:consent` event before loading
     * anything. Texts in Dutch and English.
     */
    consent?: { categories: ConsentCategory[] }
  }
}

/** Each plugin's consent categories, keys registered as `<plugin>.<key>` (`publicConsentCategories` keeps those that are on). */
const categories = new Map<string, readonly ConsentCategory[]>()

export function pluginConsentCategories(): ReadonlyMap<string, readonly ConsentCategory[]> {
  return categories
}

registerPluginSlot({
  key: 'consent',
  validate: (plugin, problems) => {
    const keys = new Set<string>()
    for (const category of plugin.consent?.categories ?? []) {
      if (!ConsentCategory.safeParse(category).success) problems.push(`consent category "${category.key}" needs a lowercase key and Dutch and English texts`)
      if (keys.has(category.key)) problems.push(`consent category "${category.key}" is declared twice`)
      keys.add(category.key)
    }
  },
  reset: () => categories.clear(),
  register: (plugin) => {
    if (plugin.consent?.categories.length) categories.set(plugin.name, plugin.consent.categories.map(category => ({ ...category, key: pluginKey(plugin.name, category.key) })))
  }
})

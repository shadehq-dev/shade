/*
 * Which plugins are on (decision 0011). Every plugin of the catalog is loaded at start; this switch decides which
 * of them are reachable. Off means: its actions are refused (`can`), its routes answer 404, its hooks, jobs and
 * AI tools stop, and its blocks and collections are hidden.
 *
 * Browser-safe (no imports): the server sets it from the `plugins` table, the admin from `/api/plugin-catalog`.
 * Until it is set, nothing is switched off (tests, scripts).
 */

let known: readonly string[] = []
let on = new Set<string>()

/** Sets the known plugin names and the ones that are on. */
export function setPluginSwitch(names: readonly string[], enabled: Iterable<string>): void {
  known = [...names]
  on = new Set(enabled)
}

/** True unless `name` is a known plugin that is off. */
export function isPluginOn(name: string): boolean {
  return !known.includes(name) || on.has(name)
}

/**
 * The plugin something belongs to, by its name: an action (`contact-form.submissions.read`), a block type
 * (`contact-form.form`), a collection action (`collections.commerce-products.read`) or a collection slug
 * (`commerce-products`). Undefined for core.
 */
export function pluginOf(id: string): string | undefined {
  const [first, second] = id.split('.')
  if (first === 'collections' && second) return pluginOf(second)
  if (first && known.includes(first)) return first
  return known.find(name => id.startsWith(`${name}-`))
}

/** False when `id` (see `pluginOf`) belongs to a plugin that is off. */
export function isAvailable(id: string): boolean {
  const plugin = pluginOf(id)
  return !plugin || on.has(plugin)
}

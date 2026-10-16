/*
 * Which plugins are on (decision 0011). Every plugin of the catalog is loaded at start; this switch decides which
 * of them are reachable. Off means: its actions are refused (`can`), its routes answer 404, its hooks, jobs and
 * AI tools stop, and its blocks and collections are hidden.
 *
 * Browser-safe (no imports): the server sets it from the `plugins` table, the admin from `/api/plugins/catalog`.
 * Until it is set, nothing is switched off (tests, scripts).
 */

let known: readonly string[] = []
let on = new Set<string>()
/** The foundation services each plugin of the catalog needs (decision 0012), set by the plugin loader. */
let services = new Map<string, readonly string[]>()
/** Whether the instance has its own website (decision 0042); until set, it does. */
let ownSite = true

/**
 * What only serves SHADE's own website (decision 0042): off like a plugin while the instance has none. Actions by
 * prefix, collections by slug.
 */
const SITE_ONLY_ACTIONS = ['theme.', 'redirects.', 'collections.navigation.', 'collections.footer.']
const SITE_ONLY_COLLECTIONS = ['navigation', 'footer']

/** Sets whether the instance has its own website. */
export function setOwnSite(value: boolean): void {
  ownSite = value
}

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
 * The plugin something belongs to, by its name: an action (`appointments.read`), a block type
 * (`appointments.booking`), a collection action (`collections.commerce-products.read`) or a collection slug
 * (`commerce-products`). Undefined for core.
 */
export function pluginOf(id: string): string | undefined {
  const [first, second] = id.split('.')
  if (first === 'collections' && second) return pluginOf(second)
  if (first && known.includes(first)) return first
  // The longest name wins: `shop-extra-items` belongs to `shop-extra`, not to `shop`.
  return known.filter(name => id.startsWith(`${name}-`)).sort((a, b) => b.length - a.length)[0]
}

/**
 * False when `id` (see `pluginOf`) belongs to a plugin that is off, or only serves the own website while the
 * instance has none (decision 0042).
 */
export function isAvailable(id: string): boolean {
  if (!ownSite && (SITE_ONLY_ACTIONS.some(prefix => id.startsWith(prefix)) || SITE_ONLY_COLLECTIONS.includes(id))) return false
  const plugin = pluginOf(id)
  return !plugin || on.has(plugin)
}

/** Sets which foundation services (`email`, `payments`) each plugin needs; the plugin loader calls it with the catalog. */
export function setPluginServices(needs: Iterable<readonly [string, readonly string[]]>): void {
  services = new Map(needs)
}

/**
 * True when a plugin that is on needs `service` (decision 0012): the service may then not stop working. For the
 * services themselves, which may not import the loader (it loads them).
 */
export function isServiceNeeded(service: string): boolean {
  return [...services].some(([name, needs]) => needs.includes(service) && isPluginOn(name))
}

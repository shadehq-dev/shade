/*
 * Which plugins are on (decision 0007). Every plugin of the catalog is loaded at start; this switch decides which
 * of them are reachable. Off means: its actions are refused (`can`), its routes answer 404, its hooks, schedules and
 * AI tools stop, and its blocks and collections are hidden.
 *
 * Browser-safe (no imports): the server sets it from the `plugins` table, the admin from `/api/plugins/catalog`.
 * Until it is set, nothing is switched off (tests, scripts).
 */

let known: readonly string[] = []
let on = new Set<string>()
/** Whether the switch is set: before, nothing is off (tests, scripts); after, only known plugins that are on are on. */
let switched = false
/** The foundation services each plugin of the catalog needs (decision 0010), set by the plugin loader. */
let services = new Map<string, readonly string[]>()
/** Sets the known plugin names and the ones that are on. No names resets it: nothing is off (as tests do between runs). */
export function setPluginSwitch(names: readonly string[], enabled: Iterable<string>): void {
  known = [...names]
  on = new Set(enabled)
  switched = known.length > 0
}

/** The plugins each plugin requires (decision 0009), set by the plugin loader. */
let requirements = new Map<string, readonly string[]>()

/** Sets which plugins each plugin requires (`requires`); the plugin loader calls it with the catalog. */
export function setPluginRequirements(needs: Iterable<readonly [string, readonly string[]]>): void {
  requirements = new Map(needs)
}

/**
 * True for a known plugin that is on, and whose required plugins (decision 0009) are on too. A name the catalog does
 * not know (a plugin that failed to load, or was removed) is off, so nothing of it stays reachable; so is a plugin
 * that builds on one that is off, whatever its own row says. Before the switch is set, everything is on.
 */
export function isPluginOn(name: string): boolean {
  return !switched || onWithRequirements(name, new Set())
}

function onWithRequirements(name: string, seen: ReadonlySet<string>): boolean {
  if (!known.includes(name) || !on.has(name) || seen.has(name)) return false
  const path = new Set([...seen, name])
  return (requirements.get(name) ?? []).every(required => onWithRequirements(required, path))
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

/** False when `id` (see `pluginOf`) belongs to a plugin that is off. */
export function isAvailable(id: string): boolean {
  const plugin = pluginOf(id)
  return !plugin || (on.has(plugin) && isPluginOn(plugin))
}

/** Sets which foundation services (`email`, `payments`) each plugin needs; the plugin loader calls it with the catalog. */
export function setPluginServices(needs: Iterable<readonly [string, readonly string[]]>): void {
  services = new Map(needs)
}

/**
 * True when a plugin that is on needs `service` (decision 0010): the service may then not stop working. For the
 * services themselves, which may not import the loader (it loads them).
 */
export function isServiceNeeded(service: string): boolean {
  return [...services].some(([name, needs]) => needs.includes(service) && isPluginOn(name))
}

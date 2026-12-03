/*
 * Which plugins are on (decision 0011). Every plugin of the catalog is loaded at start; this switch decides which
 * of them are reachable. Off means: its actions are refused (`can`), its routes answer 404, its subscriptions, schedules and
 * AI tools stop, and its collections are hidden.
 *
 * Browser-safe (no imports): the server sets it from the `plugins` table, the admin from `/api/plugins/catalog`.
 * Until it is set, nothing is switched off (tests, scripts); once set from the catalog, a name it does not know is off,
 * even when the catalog is empty.
 */

let known: readonly string[] = []
let on = new Set<string>()
/** Whether the switch is set: before, nothing is off (tests, scripts); after, only known plugins that are on are on. */
let switched = false
/** The provider settings each plugin of the catalog needs (decision 0013), set by the plugin loader. */
let needs = new Map<string, readonly string[]>()
/** Counts every change of what `isPluginOn` and `pluginOf` answer from; a cache built on them is stale when it differs. */
let epoch = 0
/** The owner of each id `pluginOf` has been asked about (undefined for core), cleared whenever the plugin set changes. */
let owners = new Map<string, string | undefined>()
/** Each plugin collection's slug and the plugin that declares it, as the content model registers them. */
let collectionOwners = new Map<string, string>()
/** The known names, longest first, for the prefix rule of `pluginOf`. */
let byLength: readonly string[] = []
/** Ids remembered at most, so a stream of odd ids cannot grow the map without end. */
const MAX_OWNERS = 4096
const MAX_OWNER_ID = 200

/** Changes whenever the switch or the plugin requirements change; a cache of what depends on them is stale when it differs. */
export function switchEpoch(): number {
  return epoch
}
/** Sets the known plugin names and the ones that are on. No names resets it: nothing is off (as tests do between runs). */
export function setPluginSwitch(names: readonly string[], enabled: Iterable<string>): void {
  known = [...names]
  on = new Set(enabled)
  switched = known.length > 0
  byLength = [...known].sort((a, b) => b.length - a.length)
  owners = new Map()
  epoch++
}

/**
 * Sets the switch from the instance's catalog (`refreshPluginSwitch`, the admin's switches): set even when the catalog
 * is empty, so a name it does not know is off then too. Only `setPluginSwitch` with no names resets it.
 */
export function setCatalogSwitch(names: readonly string[], enabled: Iterable<string>): void {
  setPluginSwitch(names, enabled)
  switched = true
  epoch++
}

/**
 * Records which plugin declares each collection (slug, plugin), as the content model registers them, so `pluginOf` (and
 * so `isAvailable`) answers for a collection what `decide` answers for its actions (`ownerOf`). Replaces the earlier set.
 */
export function setCollectionOwners(entries: Iterable<readonly [string, string]>): void {
  collectionOwners = new Map(entries)
  owners = new Map()
  epoch++
}

/** The plugins each plugin requires (decision 0012), set by the plugin loader. */
let requirements = new Map<string, readonly string[]>()

/** Sets which plugins each plugin requires (`requires`); the plugin loader calls it with the catalog. */
export function setPluginRequirements(needs: Iterable<readonly [string, readonly string[]]>): void {
  requirements = new Map(needs)
  epoch++
}

/**
 * True for a known plugin that is on, and whose required plugins (decision 0012) are on too. A name the catalog does
 * not know (a plugin that failed to load, or was removed) is off, so nothing of it stays reachable; so is a plugin
 * that builds on one that is off, whatever its own row says. Before the switch is set, everything is on.
 */
export function isPluginOn(name: string): boolean {
  return !switched || onWithRequirements(name, new Set())
}

function onWithRequirements(name: string, seen: ReadonlySet<string>, enabled: ReadonlySet<string> = on): boolean {
  if ((switched && !known.includes(name)) || !enabled.has(name) || seen.has(name)) return false
  const path = new Set([...seen, name])
  return (requirements.get(name) ?? []).every(required => onWithRequirements(required, path, enabled))
}

/**
 * The plugin something belongs to: a collection slug's declaring plugin as the content model recorded it
 * (`setCollectionOwners`), otherwise by its name: a data source (`appointments.booking`) or a slug the content model
 * does not know (`commerce-products`). Undefined for core. An action's owner is recorded as it registers (`ownerOf`,
 * `kernel/permissions.ts`), never guessed from its name.
 */
export function pluginOf(id: string): string | undefined {
  if (owners.has(id)) return owners.get(id)
  const owner = ownerByName(id)
  // Data-source names come from requests: long ones are worked out each time, not remembered.
  if (id.length > MAX_OWNER_ID) return owner
  if (owners.size >= MAX_OWNERS) owners.clear()
  owners.set(id, owner)
  return owner
}

function ownerByName(id: string): string | undefined {
  const declarer = collectionOwners.get(id)
  if (declarer !== undefined) return declarer
  const [first] = id.split('.')
  if (first && known.includes(first)) return first
  // The longest name wins: `shop-extra-items` belongs to `shop-extra`, not to `shop`.
  return byLength.find(name => id.startsWith(`${name}-`))
}

/**
 * False when `id` (see `pluginOf`) belongs to a plugin that is off. Before the switch is set nothing is off (the console's
 * commands, an API before its first refresh), as `isPluginOn` and so `decide` answer.
 */
export function isAvailable(id: string): boolean {
  if (!switched) return true
  const plugin = pluginOf(id)
  return !plugin || (on.has(plugin) && isPluginOn(plugin))
}

/** Sets which provider settings (`email`, `accounts`) each plugin needs; the plugin loader calls it with the catalog. */
export function setPluginCapabilityNeeds(plugins: Iterable<readonly [string, readonly string[]]>): void {
  needs = new Map(plugins)
}

/**
 * True when a plugin that is on needs `capability` (decision 0013): it may then not stop working. For the capability
 * registry, which may not import the loader (it loads the providers). `enabled`: the plugins that are on as Postgres
 * says (inside the provider lock), instead of this container's switch, which hears of a change only after it committed.
 */
export function isCapabilityNeeded(capability: string, enabled?: ReadonlySet<string>): boolean {
  return [...needs].some(([name, wanted]) => wanted.includes(capability) && (enabled ? onWithRequirements(name, new Set(), enabled) : isPluginOn(name)))
}

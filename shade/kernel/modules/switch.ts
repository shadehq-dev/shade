/*
 * Which modules are on (decision 0011). Every module of the catalog is loaded at start; this switch decides which
 * of them are reachable. Off means: its actions are refused (`can`), its routes answer 404, its subscriptions, schedules and
 * AI tools stop, and its collections are hidden.
 *
 * Browser-safe (no imports): the server sets it from the `plugins` table, the admin from `/api/packages/catalog`.
 * Until it is set, nothing is switched off (tests, scripts); once set from the catalog, a name it does not know is off,
 * even when the catalog is empty.
 */

let known: readonly string[] = []
let on = new Set<string>()
/** Whether the switch is set: before, nothing is off (tests, scripts); after, only known modules that are on are on. */
let switched = false
/** The provider settings each module of the catalog needs (decision 0013), set by the module loader. */
let needs = new Map<string, readonly string[]>()
/** Counts every change of what `isInstalledModuleOn` and `installedModuleOf` answer from; a cache built on them is stale when it differs. */
let epoch = 0
/** The owner of each id `installedModuleOf` has been asked about (undefined for core), cleared whenever the module set changes. */
let owners = new Map<string, string | undefined>()
/** Each module collection's slug and the module that declares it, as the content model registers them. */
let collectionOwners = new Map<string, string>()
/** The known names, longest first, for the prefix rule of `installedModuleOf`. */
let byLength: readonly string[] = []
/** Ids remembered at most, so a stream of odd ids cannot grow the map without end. */
const MAX_OWNERS = 4096
const MAX_OWNER_ID = 200

/** Changes whenever the switch or the module requirements change; a cache of what depends on them is stale when it differs. */
export function switchEpoch(): number {
  return epoch
}
/** Sets the known module names and the ones that are on. No names resets it: nothing is off (as tests do between runs). */
export function setInstalledModuleSwitch(names: readonly string[], enabled: Iterable<string>): void {
  known = [...names]
  on = new Set(enabled)
  switched = known.length > 0
  byLength = [...known].sort((a, b) => b.length - a.length)
  owners = new Map()
  epoch++
}

/**
 * Sets the switch from the instance's catalog (`refreshInstalledModuleSwitch`, the admin's switches): set even when the catalog
 * is empty, so a name it does not know is off then too. Only `setInstalledModuleSwitch` with no names resets it.
 */
export function setCatalogSwitch(names: readonly string[], enabled: Iterable<string>): void {
  setInstalledModuleSwitch(names, enabled)
  switched = true
  epoch++
}

/**
 * Records which module declares each collection (slug, module), as the content model registers them, so `installedModuleOf` (and
 * so `isAvailable`) answers for a collection what `decide` answers for its actions (`ownerOf`). Replaces the earlier set.
 */
export function setCollectionOwners(entries: Iterable<readonly [string, string]>): void {
  collectionOwners = new Map(entries)
  owners = new Map()
  epoch++
}

/** The modules each module requires (decision 0012), set by the module loader. */
let requirements = new Map<string, readonly string[]>()

/** Sets which modules each module requires (`requires`); the module loader calls it with the catalog. */
export function setModuleRequirements(needs: Iterable<readonly [string, readonly string[]]>): void {
  requirements = new Map(needs)
  epoch++
}

/**
 * True for a known module that is on, and whose required modules (decision 0012) are on too. A name the catalog does
 * not know (a module that failed to load, or was removed) is off, so nothing of it stays reachable; so is a module
 * that builds on one that is off, whatever its own row says. Before the switch is set, everything is on.
 */
export function isInstalledModuleOn(name: string): boolean {
  return !switched || onWithRequirements(name, new Set())
}

/**
 * The installed modules that are on and require `name` (decision 0012), by name: while there is one, `name` can't be
 * switched off — a built-in module a package's `requires` names counts too (decision 0019 point 15.4). Read from
 * the requirements the loader set (`setModuleRequirements`); before the switch is set, everything is on.
 */
export function installedModulesRequiring(name: string): string[] {
  // By the switch row, as the packages module's own dependents check does: a module whose required module is off
  // still has its row on, and `name` may be a built-in module, which the catalog's known names never list.
  return [...requirements.keys()]
    .filter(other => on.has(other) && (requirements.get(other) ?? []).includes(name))
}

function onWithRequirements(name: string, seen: ReadonlySet<string>, enabled: ReadonlySet<string> = on): boolean {
  if ((switched && !known.includes(name)) || !enabled.has(name) || seen.has(name)) return false
  const path = new Set([...seen, name])
  return (requirements.get(name) ?? []).every(required => onWithRequirements(required, path, enabled))
}

/**
 * The module something belongs to: a collection slug's declaring module as the content model recorded it
 * (`setCollectionOwners`), otherwise by its name: a data source (`appointments.booking`) or a slug the content model
 * does not know (`commerce-products`). Undefined for core. An action's owner is recorded as it registers (`ownerOf`,
 * `kernel/permissions.ts`), never guessed from its name.
 */
export function installedModuleOf(id: string): string | undefined {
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
 * False when `id` (see `installedModuleOf`) belongs to a module that is off. Before the switch is set nothing is off (the console's
 * commands, an API before its first refresh), as `isInstalledModuleOn` and so `decide` answer.
 */
export function isAvailable(id: string): boolean {
  if (!switched) return true
  const plugin = installedModuleOf(id)
  return !plugin || (on.has(plugin) && isInstalledModuleOn(plugin))
}

/** Sets which provider settings (`email`, `accounts`) each module needs; the module loader calls it with the catalog. */
export function setModuleCapabilityNeeds(plugins: Iterable<readonly [string, readonly string[]]>): void {
  needs = new Map(plugins)
}

/**
 * True when a module that is on needs `capability` (decision 0013): it may then not stop working. For the capability
 * registry, which may not import the loader (it loads the providers). `enabled`: the modules that are on as Postgres
 * says (inside the provider lock), instead of this container's switch, which hears of a change only after it committed.
 */
export function isCapabilityNeeded(capability: string, enabled?: ReadonlySet<string>): boolean {
  return [...needs].some(([name, wanted]) => wanted.includes(capability) && (enabled ? onWithRequirements(name, new Set(), enabled) : isInstalledModuleOn(name)))
}

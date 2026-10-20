import * as z from 'zod'
import { routeAuthKind, routeVisitorAbility, type ShadePlugin } from './define'
import { pluginSlots } from './slots'
import { sharedVisitorGroupsOf } from './visitor-groups'

/*
 * What a plugin can do beyond the admin, as the install consent screen lists it (decision 0053; the platform plan's
 * security rule 2): routes for anyone and for signed-in visitors, visitors' data, the submissions of forms an admin
 * connects to it, outside addresses, background work, and what the plugin's own actor may do (`uses`, decision 0055).
 * `shade-plugin build` writes them into the package, where the signature covers them; installing shows them and asks
 * again when an update can do more; the API refuses a package whose manifest can do more than its list says.
 * Browser-safe: the package schema (plugin-manager/shared/packages.ts) uses it.
 */

/** The kinds of abilities, in the order the consent screen shows them. */
export const PLUGIN_ABILITY_KINDS = ['visitorRoutes', 'visitorGroups', 'visitorTables', 'personalData', 'formSubmissions', 'publicRoutes', 'readRoutes', 'rebuilds', 'outsideSources', 'jobs', 'uses', 'sharedCollections', 'sharedVisitorGroups'] as const
export type PluginAbilityKind = (typeof PLUGIN_ABILITY_KINDS)[number]

const Names = z.array(z.string().min(1).max(300)).max(500)

/**
 * A plugin's abilities by kind, each a list of names:
 * - `visitorRoutes`: its routes for signed-in visitors, as `<METHOD> <path>` (the plugin sees who they are), with the
 *   ability a route needs after it (`GET /bookings (bookings.read)`, decision 0070);
 * - `visitorGroups`: its visitor groups (decision 0070), one line per group, scope, ability (those of included groups
 *   too) and group it assigns (`visitorGroupAbilityLines`), so widening any of them is a new line;
 * - `visitorTables`: its tables referring to visitor accounts (`visitorReference`);
 * - `personalData`: its personal data sources, by key;
 * - `formSubmissions`: `onSubmission` when it can receive the submissions of forms an admin connects to it
 *   (`forms.onSubmission`, decision 0055);
 * - `publicRoutes`: its routes anyone can call, as `<METHOD> <path>`;
 * - `readRoutes`: what it adds to the read API that sites build from (decision 0059), as `GET /api/v1/content/<name><path>`
 *   and `site <key>` for a part of the site data;
 * - `rebuilds`: `rebuild` when it takes part in every rebuild of the frontends (the manifest's `rebuild`);
 * - `outsideSources`: outside addresses its site parts or admin screens load from, as `<site|admin> <kind> <source>`;
 * - `jobs`: its background jobs, by name;
 * - `uses`: the actions its own actor may perform in its jobs and its public and visitor routes (decision 0055), such
 *   as `collections.posts.read`; with a required plugin's shared collections among them (decision 0057);
 * - `sharedCollections`: its collections that plugins requiring it may be granted (`shares.collections`, decision
 *   0057), by slug;
 * - `sharedVisitorGroups`: its visitor groups whose abilities plugins requiring it may check (`shares.visitorGroups`,
 *   decision 0070), by name.
 * Strict: a kind this SHADE doesn't know is refused, never ignored, so nothing goes unshown.
 */
export const PluginAbilities = z.strictObject({
  visitorRoutes: Names.optional(),
  visitorTables: Names.optional(),
  personalData: Names.optional(),
  formSubmissions: Names.optional(),
  publicRoutes: Names.optional(),
  readRoutes: Names.optional(),
  rebuilds: Names.optional(),
  outsideSources: Names.optional(),
  jobs: Names.optional(),
  uses: Names.optional(),
  sharedCollections: Names.optional(),
  visitorGroups: Names.optional(),
  sharedVisitorGroups: Names.optional()
})
export type PluginAbilities = z.infer<typeof PluginAbilities>

/** The same abilities, each list sorted and without repeats, and empty lists left out: what is signed and compared. */
export function normalizeAbilities(abilities: Readonly<Partial<Record<PluginAbilityKind, readonly string[]>>>): PluginAbilities {
  const normal: PluginAbilities = {}
  for (const kind of PLUGIN_ABILITY_KINDS) {
    const names = [...new Set(abilities[kind] ?? [])].sort()
    if (names.length) normal[kind] = names
  }
  return normal
}

/**
 * What a plugin's manifest can do: its public and visitor routes, its outside addresses, jobs and the actions its
 * own actor may perform (the kernel's parts), and what each feature's slot adds (`PluginSlot.abilities`: personal
 * data, tables referring to visitors).
 */
export function pluginAbilities(plugin: ShadePlugin): PluginAbilities {
  const routes = plugin.server?.routes ?? []
  const found: Partial<Record<PluginAbilityKind, string[]>> = {
    visitorRoutes: routes.filter(route => routeAuthKind(route) === 'visitor').map((route) => {
      const ability = routeVisitorAbility(route)
      return `${route.method} ${route.path}${ability ? ` (${ability})` : ''}`
    }),
    publicRoutes: routes.filter(route => routeAuthKind(route) === 'public').map(route => `${route.method} ${route.path}`),
    outsideSources: (['site', 'admin'] as const).flatMap(side => Object.entries(plugin.contentSecurity?.[side] ?? {})
      .flatMap(([kind, sources]) => (sources as readonly string[] | undefined ?? []).map(source => `${side} ${kind} ${source}`))),
    jobs: (plugin.jobs ?? []).map(job => job.name),
    uses: [...(plugin.uses ?? [])],
    sharedCollections: [...(plugin.shares?.collections ?? [])],
    sharedVisitorGroups: sharedVisitorGroupsOf(plugin)
  }
  for (const slot of pluginSlots()) {
    for (const [kind, names] of Object.entries(slot.abilities?.(plugin) ?? {}) as [PluginAbilityKind, string[] | undefined][]) {
      found[kind] = [...(found[kind] ?? []), ...(names ?? [])]
    }
  }
  return normalizeAbilities(found)
}

/** What `abilities` has that `listed` doesn't (nothing when `listed` covers it). No list is an empty one. */
export function abilitiesBeyond(abilities: PluginAbilities, listed: PluginAbilities | null | undefined): PluginAbilities {
  const beyond: Partial<Record<PluginAbilityKind, string[]>> = {}
  for (const kind of PLUGIN_ABILITY_KINDS) {
    const known = new Set(listed?.[kind] ?? [])
    beyond[kind] = (abilities[kind] ?? []).filter(name => !known.has(name))
  }
  return normalizeAbilities(beyond)
}

/** True when there is any ability in the list. */
export const hasAbilities = (abilities: PluginAbilities): boolean => PLUGIN_ABILITY_KINDS.some(kind => (abilities[kind]?.length ?? 0) > 0)

/** The abilities in one line, for errors and logs: `visitorRoutes GET /notes, POST /notes; jobs sync`. */
export const describeAbilities = (abilities: PluginAbilities): string =>
  PLUGIN_ABILITY_KINDS.filter(kind => abilities[kind]?.length).map(kind => `${kind} ${abilities[kind]!.join(', ')}`).join('; ')

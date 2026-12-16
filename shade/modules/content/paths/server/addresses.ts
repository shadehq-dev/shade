import { eq } from 'drizzle-orm'
import { forModule, moduleCallback, type ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { isInstalledModuleOn } from '../../../../kernel/modules/switch.ts'
import type { SiteSettings } from '../../../settings/settings/shared/index.ts'
import type { PublishedPageSummary } from '../shared/index.ts'
import { publicPaths } from './paths.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * Public addresses (decision 0003, cleanup step 4; modules' since decision 0012): the one place that says where
 * entries live on the site. A source per kind of address registers here, from the module that gives them (the website
 * module: pages by their slug, items through their collection's template, decision 0012); the read models, redirects,
 * modules and the sitemap read them all through `publicAddresses`. Only the follow (`moves.ts`) asks the sources for
 * every address (`sourceAddresses`): it keeps what they say in the address index (`public_paths`), and
 * `publicAddresses` reads that in one query. Languages (decision 0008): the default language lives at `/<slug>`, every
 * visible other language at `/<code>/<slug>`.
 */

/** The public languages: the default and the visible others. */
export interface PublishedLanguages { default: string, visible: string[] }

export const languagesOf = (settings: SiteSettings): PublishedLanguages => ({
  default: settings.languages.default,
  visible: settings.languages.others.filter(other => other.visible).map(other => other.code)
})

/** Site path of a slug: `/about` in the default language, `/en/about` in others. */
export function pathOf(languages: PublishedLanguages, locale: string, slug: string): string {
  if (locale === languages.default) return slug ? `/${slug}` : '/'
  return slug ? `/${locale}/${slug}` : `/${locale}`
}

/** One public address: an entry of a collection at a path, in one language. */
export interface PublishedAddress extends PublishedPageSummary {
  collection: string
}

/** How entries of some collections get their addresses. */
export interface AddressSource {
  /** A name for the source, unique: a module's start with its name (`website.pages`). */
  name: string
  /** Whether it gives the entries of `collection` addresses. */
  covers: (collection: string) => boolean
  /**
   * The addresses of every entry it covers, in every public language. Read by the follow as the system (`ctx`), which
   * keeps them in the address index; nothing else calls it for every address.
   */
  list: (ctx: ServiceContext, languages: PublishedLanguages) => Promise<PublishedAddress[]>
  /**
   * The paths of some of the entries it covers in one language, by id, for links (a page's links, an entry's link
   * fields); those without an address there are left out. Optional: without it `list` is read.
   */
  paths?: (ctx: ServiceContext, languages: PublishedLanguages, entries: readonly { collection: string, id: string }[], locale: string) => Promise<Map<string, string>>
  /**
   * The addresses a publish of `entry` may have moved, in every public language: after an item's publish, that item's
   * own (none for another collection's publish that moves none of its entries). `null` when only reading every address
   * can say (a template page's publish moves every item). Optional: without it `list` is read. Reads as the caller.
   */
  moved?: (ctx: ServiceContext, languages: PublishedLanguages, entry: { collection: string, id: string }) => Promise<PublishedAddress[] | null>
}

/**
 * Where the items of a collection live, for data sources and links (`DataItem.path`): a function of an item's slug in
 * a language, or null when the collection's items have no pages. A module gives it with its address sources.
 */
export type ItemPaths = (db: DbOrTx, collection: string, locale?: string) => Promise<((slug: string) => string) | null>

const sources = new Map<string, { plugin?: string, source: AddressSource }>()
const itemPathSources = new Map<string, ItemPaths>()

/** Whether a source counts now: core's always, a module's while it is on. */
const live = (entry: { plugin?: string }) => !entry.plugin || isInstalledModuleOn(entry.plugin)

/**
 * Adds a source. Sources registered earlier win a path that two of them claim in a language (a page wins over an
 * item at the same address). Registering a name again replaces it, in its place. `plugin`: the module that gives it
 * (the `paths` feature part), whose sources count only while it is on.
 */
export function registerAddressSource(source: AddressSource, plugin?: string): void {
  sources.set(source.name, plugin ? { plugin, source: asModule(source, plugin) } : { source })
}

/** A module's source, run as the module (`forModule`): its handle reaches the module's own tables, as row-level security asks. */
function asModule(source: AddressSource, plugin: string): AddressSource {
  // Called through `source` each time, so a source replaced or spied on after it registered is the one run.
  return {
    ...source,
    list: (ctx, languages) => source.list(forModule(ctx, plugin), languages),
    ...(source.moved ? { moved: (ctx: ServiceContext, languages: PublishedLanguages, entry: { collection: string, id: string }) => source.moved!(forModule(ctx, plugin), languages, entry) } : {})
  }
}

/** Adds a module's item paths (the `paths` feature part). */
export function registerItemPaths(plugin: string, paths: ItemPaths): void {
  itemPathSources.set(plugin, moduleCallback(plugin, paths))
}

/** Forgets the modules' sources and item paths (the feature part's reset); core's own stay. */
export function clearModuleAddresses(): void {
  for (const [name, entry] of sources) if (entry.plugin) sources.delete(name)
  itemPathSources.clear()
}

/** Whether some source gives the entries of `collection` addresses (publishing them can move an address). */
export function hasAddresses(collection: string): boolean {
  return [...sources.values()].some(entry => live(entry) && entry.source.covers(collection))
}

/** Sorted by path, then language: the order every address list is given in. */
const byPath = (a: PublishedAddress, b: PublishedAddress) => a.path.localeCompare(b.path) || a.locale.localeCompare(b.locale)

/**
 * Every public address in every public language, sorted by path, as the address index holds them: one query, not a
 * read of every source. The index is what the last follow saw (`followPublicPaths`; how far behind it can be is in
 * the paths README, "Freshness"). A source whose module is off, and a language no longer public, count at once.
 */
export async function publicAddresses(ctx: ServiceContext, languages: PublishedLanguages): Promise<PublishedAddress[]> {
  const locales = new Set([languages.default, ...languages.visible])
  const covered = new Map<string, boolean>()
  const rows = await db(ctx).select({
    key: publicPaths.key,
    path: publicPaths.path,
    collection: publicPaths.collection,
    slug: publicPaths.slug,
    title: publicPaths.title,
    noindex: publicPaths.noindex,
    publishedAt: publicPaths.entryPublishedAt,
    updatedAt: publicPaths.entryUpdatedAt
  }).from(publicPaths).where(eq(publicPaths.live, true))
  const out: PublishedAddress[] = []
  for (const row of rows) {
    const at = row.key.lastIndexOf(':')
    const locale = row.key.slice(at + 1)
    if (!locales.has(locale)) continue
    let on = covered.get(row.collection)
    if (on === undefined) covered.set(row.collection, on = hasAddresses(row.collection))
    if (!on) continue
    // The sources' own key order, so the answer is the one they gave.
    out.push({ collection: row.collection, id: row.key.slice(0, at), locale, slug: row.slug, path: row.path, title: row.title, noindex: row.noindex, publishedAt: row.publishedAt, updatedAt: row.updatedAt })
  }
  return out.sort(byPath)
}

/** Every address every source gives now, in every public language, sorted by path: what the follow keeps in the index. */
export async function sourceAddresses(ctx: ServiceContext, languages: PublishedLanguages): Promise<PublishedAddress[]> {
  const out = await claimed(ctx, languages, source => source.list(ctx, languages))
  return out!.sort(byPath)
}

/**
 * The addresses a publish of `entry` may have moved (read and publish speed RP3): each source's `moved` where it has
 * one, else its whole `list`, a path two sources claim going to the earlier one as in `publicAddresses`. Null when a
 * source can only say by reading every address. Unsorted.
 */
export function movedAddresses(ctx: ServiceContext, languages: PublishedLanguages, entry: { collection: string, id: string }): Promise<PublishedAddress[] | null> {
  return claimed(ctx, languages, source => source.moved ? source.moved(ctx, languages, entry) : source.list(ctx, languages))
}

/** What `read` gives of each source that counts, in order: a path in a language goes to the first source that claims it. */
async function claimed(ctx: ServiceContext, languages: PublishedLanguages, read: (source: AddressSource) => Promise<PublishedAddress[] | null>): Promise<PublishedAddress[] | null> {
  const taken = new Set<string>()
  const out: PublishedAddress[] = []
  for (const entry of sources.values()) {
    if (!live(entry)) continue
    const found = await read(entry.source)
    if (!found) return null
    for (const address of found) {
      const key = `${address.locale} ${address.path}`
      if (taken.has(key)) continue
      taken.add(key)
      out.push(address)
    }
  }
  return out
}

/**
 * The paths of linked entries in a language, by id (entries' links, decision 0003): each source's own `paths` for the
 * entries it covers, else its `list`. Entries without an address there are left out (a site renders the link as text).
 */
export async function entryPaths(ctx: ServiceContext, languages: PublishedLanguages, links: readonly { collection: string, id: string }[], locale: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  let rest = [...new Map(links.map(link => [link.id, link])).values()]
  for (const entry of sources.values()) {
    if (!live(entry) || !rest.length) continue
    const covered = rest.filter(link => entry.source.covers(link.collection))
    if (!covered.length) continue
    const found = entry.source.paths
      ? await entry.source.paths(ctx, languages, covered, locale)
      : new Map((await entry.source.list(ctx, languages)).filter(address => address.locale === locale && covered.some(link => link.id === address.id)).map(address => [address.id, address.path]))
    for (const [id, path] of found) if (!out.has(id)) out.set(id, path)
    rest = rest.filter(link => !out.has(link.id))
  }
  return out
}

/**
 * The path of a collection's items in a language (`@shadestack/module-sdk/server`): a function of the item's slug, or
 * null when no module that is on gives the collection's items pages (for the website module: no published template).
 */
export async function itemPathsOf(ctx: DataContext, collection: string, locale?: string): Promise<((slug: string) => string) | null> {
  for (const [plugin, paths] of itemPathSources) {
    if (!isInstalledModuleOn(plugin)) continue
    const found = await paths(db(ctx), collection, locale)
    if (found) return found
  }
  return null
}

/** The titles of entries with an address, by id, in the default language (forms' "sent from"); those without one are left out. */
export async function addressTitles(ctx: ServiceContext, languages: PublishedLanguages, ids: readonly string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map()
  const wanted = new Set(ids)
  return new Map((await publicAddresses(ctx, languages)).filter(address => wanted.has(address.id) && address.locale === languages.default).map(address => [address.id, address.title]))
}

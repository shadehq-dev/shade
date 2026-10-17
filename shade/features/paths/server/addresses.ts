import type { ServiceContext } from '../../../platform/context'
import type { SiteSettings } from '../../settings/shared'
import type { PublicPageSummary } from '../shared'

/*
 * Public addresses (decision 0048, cleanup step 4): the one place that says where entries live on the site. A
 * source per kind of address registers here (pages by their slug, items through their collection's template,
 * decision 0013); the public read model, redirects, plugins and the sitemap read them all through
 * `publicAddresses`. Languages (decision 0015): the default language lives at `/<slug>`, every visible other
 * language at `/<code>/<slug>`.
 */

/** The public languages: the default and the visible others. */
export interface PublicLanguages { default: string, visible: string[] }

export const languagesOf = (settings: SiteSettings): PublicLanguages => ({
  default: settings.languages.default,
  visible: settings.languages.others.filter(other => other.visible).map(other => other.code)
})

/** Site path of a slug: `/about` in the default language, `/en/about` in others. */
export function pathOf(languages: PublicLanguages, locale: string, slug: string): string {
  if (locale === languages.default) return slug ? `/${slug}` : '/'
  return slug ? `/${locale}/${slug}` : `/${locale}`
}

/** One public address: an entry of a collection at a path, in one language. */
export interface PublicAddress extends PublicPageSummary {
  collection: string
}

/** How entries of some collections get their addresses. */
export interface AddressSource {
  /** A name for the source (`pages`, `items`), unique. */
  name: string
  /** Whether it gives the entries of `collection` addresses. */
  covers: (collection: string) => boolean
  /** The addresses of every entry it covers, in every public language. Reads as the caller (`ctx`). */
  list: (ctx: ServiceContext, languages: PublicLanguages) => Promise<PublicAddress[]>
}

const sources = new Map<string, AddressSource>()

/**
 * Adds a source. Sources registered earlier win a path that two of them claim in a language (a page wins over an
 * item at the same address). Registering a name again replaces it, in its place.
 */
export function registerAddressSource(source: AddressSource): void {
  sources.set(source.name, source)
}

/** Whether some source gives the entries of `collection` addresses (publishing them can move an address). */
export function hasAddresses(collection: string): boolean {
  return [...sources.values()].some(source => source.covers(collection))
}

/** Every public address of every source, in every public language, sorted by path. */
export async function publicAddresses(ctx: ServiceContext, languages: PublicLanguages): Promise<PublicAddress[]> {
  const taken = new Set<string>()
  const out: PublicAddress[] = []
  for (const source of sources.values()) {
    for (const address of await source.list(ctx, languages)) {
      const key = `${address.locale} ${address.path}`
      if (taken.has(key)) continue
      taken.add(key)
      out.push(address)
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path) || a.locale.localeCompare(b.locale))
}

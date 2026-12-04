import { and, eq, inArray } from 'drizzle-orm'
import { pathOf, type AddressSource, type ItemPaths, type PublishedAddress } from '@shadestack/module-sdk/server'
import { PAGES, POSTS } from '../shared/collections.ts'
import { entryProbePages, entryProbePosts } from './collections.generated.sql.ts'

/*
 * Where the fixture's entries live, as a module that keeps a website gives them (the `paths` feature part, decision 0012), so
 * core's tests can link to them and read their paths: published pages at their slug, published posts at
 * `/posts/<slug>`, in every public language (the default language's slug in all of them). Posts say which addresses a
 * publish moved (`moved`: the published post's own, nothing for another collection's publish); pages are read whole.
 */

const iso = (date: Date | null) => (date ?? new Date(0)).toISOString()

function source(collection: string, table: typeof entryProbePages | typeof entryProbePosts, prefix: string, partial: boolean): AddressSource {
  const read = async (ctx: Parameters<AddressSource['list']>[0], languages: Parameters<AddressSource['list']>[1], ids?: string[]) => {
    const rows = await ctx.db.select().from(table).where(and(eq(table.status, 'published'), ids ? inArray(table.id, ids) : undefined))
    const out: PublishedAddress[] = []
    for (const locale of [languages.default, ...languages.visible]) {
      for (const row of rows) {
        if (row.slug === null) continue
        const slug = `${prefix}${row.slug}`
        out.push({ collection, id: row.id, locale, slug, path: pathOf(languages, locale, slug), title: row.title ?? '', noindex: false, publishedAt: iso(row.publishedAt), updatedAt: iso(row.updatedAt) })
      }
    }
    return out
  }
  const whole: AddressSource = { name: `entry-probe.${collection}`, covers: slug => slug === collection, list: (ctx, languages) => read(ctx, languages) }
  return partial ? { ...whole, moved: async (ctx, languages, entry) => entry.collection === collection ? read(ctx, languages, [entry.id]) : [] } : whole
}

export const probeAddresses: AddressSource[] = [source(PAGES, entryProbePages, '', false), source(POSTS, entryProbePosts, 'posts/', true)]

/** Posts live at `/posts/<slug>` (in the default language's form: enough for the tests). */
export const probeItemPaths: ItemPaths = async (_db, collection) => collection === POSTS ? slug => `/posts/${slug}` : null

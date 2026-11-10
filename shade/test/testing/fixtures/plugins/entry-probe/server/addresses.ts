import { eq } from 'drizzle-orm'
import { pathOf, type AddressSource, type ItemPaths, type PublishedAddress } from '@shadestack/plugin-sdk/server'
import { PAGES, POSTS } from '../shared/collections.ts'
import { entryProbePages, entryProbePosts } from './collections.generated.sql.ts'

/*
 * Where the fixture's entries live, as a plugin that keeps a website gives them (the `paths` feature part, decision 0013), so
 * core's tests can link to them and read their paths: published pages at their slug, published posts at
 * `/posts/<slug>`, in every public language (the default language's slug in all of them).
 */

const iso = (date: Date | null) => (date ?? new Date(0)).toISOString()

function source(collection: string, table: typeof entryProbePages | typeof entryProbePosts, prefix: string): AddressSource {
  return {
    name: `entry-probe.${collection}`,
    covers: slug => slug === collection,
    list: async (ctx, languages) => {
      const rows = await ctx.db.select().from(table).where(eq(table.status, 'published'))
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
  }
}

export const probeAddresses: AddressSource[] = [source(PAGES, entryProbePages, ''), source(POSTS, entryProbePosts, 'posts/')]

/** Posts live at `/posts/<slug>` (in the default language's form: enough for the tests). */
export const probeItemPaths: ItemPaths = async (_db, collection) => collection === POSTS ? slug => `/posts/${slug}` : null

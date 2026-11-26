import { dataSourceShape, getPublicEntry, resolveDataSource, getPublicMedia, getPublicSite, listPublicEntries, searchPublished, matchPluginRead, notFound, readContentPreview, readPluginModel, READ_CONTENT_TYPES } from '@shadestack/core/services'
import { ContentPreviewQuery, Id, PublishedEntryListQuery, SearchQuery } from '@shadestack/core/schema'
import * as z from 'zod'
import type { Ctx } from '../env.ts'
import { param, query } from '../input.ts'

/** `locale`: one of the site's visible languages; the default language when missing. */
export const Locale = z.object({ locale: z.string().max(10).optional() })
export const MediaIds = Locale.extend({
  ids: z.string().transform(value => value.split(',').filter(Boolean)).pipe(z.array(Id).max(100))
})
/**
 * `parameters` is the source's settings as JSON; `page` the address of the page the items are shown on (a path on the
 * site, as the page's links are), so a menu can mark its current item.
 */
export const DataQuery = Locale.extend({
  page: z.string().max(2000).regex(/^\/(?![/\\])/, 'A path on the site').optional(),
  parameters: z.string().max(4000).default('{}').transform((text, issue) => {
    try {
      return JSON.parse(text) as unknown
    } catch {
      issue.addIssue({ code: 'custom', message: 'Invalid JSON', params: { key: 'api.errors.invalidJson' } })
      return z.NEVER
    }
  })
})

/*
 * The read API used by the site build and the /preview server (routes/content.ts: /api/v1/content, read-scope token).
 * Served by the admin role: it is build traffic, not visitor traffic.
 */
export const site = async (c: Ctx) => c.json(await getPublicSite(c.var.ctx, query(c, Locale).locale))

/** `?ids=<uuid>,<uuid>&locale=en` */
export async function media(c: Ctx) {
  const { ids, locale } = query(c, MediaIds)
  return c.json(await getPublicMedia(c.var.ctx, ids, locale))
}

/** Items of a data source, and how to show their fields: `?parameters=<json>&locale=en&page=/en/about` (0008). */
export async function data(c: Ctx) {
  const { parameters, locale, page } = query(c, DataQuery)
  const name = param(c, 'name')
  return c.json({ items: await resolveDataSource(c.var.ctx, name, parameters, { locale, page }), fields: await dataSourceShape(c.var.ctx, name) })
}

/** `?q=&lang=&collections=&limit=&cursor=`: full-text search over published entries, best match first (decision 0008 point 12). */
export const search = async (c: Ctx) => c.json(await searchPublished(c.var.ctx, query(c, SearchQuery)))

/** Published entries of a collection with `publicApi` (404 otherwise). `where`, `sort`, pagination like the admin API. */
export const entries = async (c: Ctx) => c.json(await listPublicEntries(c.var.ctx, param(c, 'slug'), query(c, PublishedEntryListQuery)))
/** One published entry by id or by the collection's slug field (`?locale=en`: translated slugs and text). */
export const entry = async (c: Ctx) => c.json(await getPublicEntry(c.var.ctx, param(c, 'slug'), param(c, 'idOrSlug'), query(c, Locale)))
/** What a core preview link shows (`?token=…`, C14): an entry's version or a version set, never kept by a cache. */
export const preview = async (c: Ctx) => {
  c.header('cache-control', 'no-store')
  c.header('x-robots-tag', 'noindex, nofollow')
  return c.json(await readContentPreview(c.var.ctx, query(c, ContentPreviewQuery)))
}

/**
 * A plugin's read model (decision 0012): the route a plugin that is on registered for this path under its prefix
 * (`/api/v1/content/<plugin>/…`), run as the plugin's
 * reader in a read-only transaction once the token holds `content.read` (`readPluginModel`). JSON, or the plugin's own
 * answer of an allowed type, never kept by a cache and never sniffed, with only the headers set here. Its own status
 * passes when it is a 2xx or a 4xx (its "not found"); a redirect or any other status is the plugin's bug, a 500, never
 * sent on. 404 for a path nothing serves.
 */
export async function pluginRead(c: Ctx) {
  const path = c.req.path.slice('/api/v1/content'.length) || '/'
  const match = matchPluginRead(path)
  if (!match) throw notFound({ key: 'api.errors.unknownReadRoute' }, 'Unknown read route')
  const queryValues = Object.fromEntries(Object.entries(c.req.queries()).map(([key, values]) => [key, values.length === 1 ? values[0]! : values]))
  const answer = await readPluginModel(c.var.ctx, path, queryValues)
  if (!(answer instanceof Response)) return c.json(answer ?? null)
  const named = `The ${match.plugin} plugin's read model ${match.route.path}`
  const type = (answer.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  if (!READ_CONTENT_TYPES.includes(type)) throw new Error(`${named} answered with ${type || 'no type'}`)
  const status = answer.status
  if (!((status >= 200 && status < 300) || (status >= 400 && status < 500))) throw new Error(`${named} answered with status ${status}`)
  return new Response(answer.body, {
    status,
    headers: { 'content-type': answer.headers.get('content-type')!, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
  })
}

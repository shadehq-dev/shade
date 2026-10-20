import { listPublicBlockTypes, dataSourceShape, getPublicEntry, resolveDataSource, getPublicMedia, getPublicSite, listPublicEntries, matchPluginRead, notFound, readContext, READ_CONTENT_TYPES } from '@shadestack/core/services'
import { Id, PublicEntryListQuery } from '@shadestack/core/schema'
import * as z from 'zod'
import type { Ctx } from '../env'
import { param, query } from '../input'

/** `locale`: one of the site's visible languages; the default language when missing. */
export const Locale = z.object({ locale: z.string().max(10).optional() })
export const MediaIds = Locale.extend({
  ids: z.string().transform(value => value.split(',').filter(Boolean)).pipe(z.array(Id).max(100))
})
/** `parameters` is the block's settings as JSON. */
export const DataQuery = Locale.extend({
  parameters: z.string().max(4000).default('{}').transform((text, issue) => {
    try {
      return JSON.parse(text) as unknown
    } catch {
      issue.addIssue({ code: 'custom', message: 'Invalid JSON' })
      return z.NEVER
    }
  })
})

/*
 * The read API used by the site build and the /preview server (routes/content.ts: /api/v1/content, read-scope token).
 * Served by the admin role: it is build traffic, not visitor traffic.
 */
export const site = async (c: Ctx) => c.json(await getPublicSite(c.var.ctx, query(c, Locale).locale))
/** Every block type with its props as JSON Schema, for other frameworks (decision 0041). */
export const blocks = async (c: Ctx) => c.json(await listPublicBlockTypes(c.var.ctx))

/** `?ids=<uuid>,<uuid>&locale=en` */
export async function media(c: Ctx) {
  const { ids, locale } = query(c, MediaIds)
  return c.json(await getPublicMedia(c.var.ctx, ids, locale))
}

/** Items of a data source for a data block, and how to show their fields: `?parameters=<json>&locale=en` (0013). */
export async function data(c: Ctx) {
  const { parameters, locale } = query(c, DataQuery)
  const name = param(c, 'name')
  return c.json({ items: await resolveDataSource(c.var.ctx, name, parameters, { locale }), fields: await dataSourceShape(c.var.ctx, name) })
}

/** Published entries of a collection with `publicApi` (404 otherwise). `where`, `sort`, pagination like the admin API. */
export const entries = async (c: Ctx) => c.json(await listPublicEntries(c.var.ctx, param(c, 'slug'), query(c, PublicEntryListQuery)))
/** One published entry by id or by the collection's slug field (`?locale=en`: translated slugs and text). */
export const entry = async (c: Ctx) => c.json(await getPublicEntry(c.var.ctx, param(c, 'slug'), param(c, 'idOrSlug'), query(c, Locale)))

/**
 * A plugin's read model (decision 0059): the route a plugin that is on registered for this path, run as the plugin's
 * reader once the token holds `site.read`. JSON, or the plugin's own answer of an allowed type, never kept by a cache
 * and never sniffed. 404 for a path nothing serves.
 */
export async function pluginRead(c: Ctx) {
  const path = c.req.path.slice('/api/v1/content'.length) || '/'
  const match = matchPluginRead(path)
  if (!match) throw notFound('Unknown read route')
  const ctx = readContext(c.var.ctx, match.plugin)
  const queryValues = Object.fromEntries(Object.entries(c.req.queries()).map(([key, values]) => [key, values.length === 1 ? values[0]! : values]))
  const answer = await match.route.handler(ctx, { params: match.params, query: queryValues })
  if (!(answer instanceof Response)) return c.json(answer ?? null)
  const type = (answer.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  if (!READ_CONTENT_TYPES.includes(type)) throw new Error(`The ${match.plugin} plugin's read model ${match.route.path} answered with ${type || 'no type'}`)
  return new Response(answer.body, {
    status: answer.status >= 200 && answer.status < 400 ? answer.status : 500,
    headers: { 'content-type': answer.headers.get('content-type')!, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
  })
}

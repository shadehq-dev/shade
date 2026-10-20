import { listPublicBlockTypes, dataSourceShape, getPreviewPage, getPublicEntry, listPublicRedirects, resolveDataSource, getPublicMedia, getPublicPage, getPublicSite, listPublicEntries, listPublicPages } from '@shadestack/core/services'
import { Id, PublicEntryListQuery, Slug } from '@shadestack/core/schema'
import { fontFacesCss, themeToCss } from '@shadestack/core/blocks'
import * as z from 'zod'
import type { Ctx } from '../env'
import { param, query } from '../input'

/** `locale`: one of the site's visible languages; the default language when missing. */
export const Locale = z.object({ locale: z.string().max(10).optional() })
export const BySlug = Locale.extend({ slug: Slug.default('') })
export const MediaIds = Locale.extend({
  ids: z.string().transform(value => value.split(',').filter(Boolean)).pipe(z.array(Id).max(100))
})
export const PreviewQuery = z.object({ token: z.string().min(1).max(2000) })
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
/** The theme as CSS variables, with the web fonts, as the Astro site uses it (decision 0041). */
export async function themeCss(c: Ctx) {
  const data = await getPublicSite(c.var.ctx)
  return c.body(fontFacesCss(data.fontFaces) + themeToCss(data.theme), 200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-store' })
}
export const pages = async (c: Ctx) => c.json(await listPublicPages(c.var.ctx))
/** Every redirect, for the build's redirect pages. */
export const redirects = async (c: Ctx) => c.json(await listPublicRedirects(c.var.ctx))

/** `?slug=services/web-design&locale=en`. Omit `slug` (or pass `""`) for the home page. */
export async function page(c: Ctx) {
  const { slug, locale } = query(c, BySlug)
  return c.json(await getPublicPage(c.var.ctx, slug, locale))
}

/** `?ids=<uuid>,<uuid>&locale=en` */
export async function media(c: Ctx) {
  const { ids, locale } = query(c, MediaIds)
  return c.json(await getPublicMedia(c.var.ctx, ids, locale))
}

/** Draft page for /preview: needs the read token and a signed, short-lived preview token. */
export const preview = async (c: Ctx) =>
  c.json(await getPreviewPage(c.var.ctx, query(c, PreviewQuery).token, c.var.runtime.config.APP_SECRET))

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

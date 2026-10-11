import { dataSourceShape, getPreviewPage, reportBuild, getPublicEntry, listPublicRedirects, resolveDataSource, getPublicMedia, getPublicPage, getPublicSite, listPublicEntries, listPublicPages } from '@shadecms/shade/core'
import { Id, PublicEntryListQuery, ReportBuildInput, Slug } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import * as z from 'zod'
import type { AppEnv } from '../../http/env'
import { body, param, query } from '../../http/input'

/** `locale`: one of the site's visible languages; the default language when missing. */
const Locale = z.object({ locale: z.string().max(10).optional() })
const BySlug = Locale.extend({ slug: Slug.default('') })
const MediaIds = Locale.extend({
  ids: z.string().transform(value => value.split(',').filter(Boolean)).pipe(z.array(Id).max(100))
})
const PreviewQuery = z.object({ token: z.string().min(1).max(2000) })
/** `parameters` is the block's settings as JSON. */
const DataQuery = Locale.extend({
  parameters: z.string().max(4000).default('{}').transform((text, issue) => {
    try {
      return JSON.parse(text) as unknown
    } catch {
      issue.addIssue({ code: 'custom', message: 'Invalid JSON' })
      return z.NEVER
    }
  })
})

/**
 * /api/public/* — the read API used by the site build and the /preview server (read-scope token).
 * Served by the admin role: it is build traffic, not visitor traffic.
 */
export const readApiRoutes = new Hono<AppEnv>()
  .get('/site', async c => c.json(await getPublicSite(c.var.ctx, query(c, Locale).locale)))
  .get('/pages', async c => c.json(await listPublicPages(c.var.ctx)))
  /** Every redirect, for the build's redirect pages. */
  .get('/redirects', async c => c.json(await listPublicRedirects(c.var.ctx)))
  /** The builder (site runner) reports how a build went; "Site up to date" in the admin waits for this. */
  .post('/deploys/report', async c => c.json(await reportBuild(c.var.ctx, await body(c, ReportBuildInput))))
  /** `?slug=services/web-design&locale=en`. Omit `slug` (or pass `""`) for the home page. */
  .get('/pages/by-slug', async (c) => {
    const { slug, locale } = query(c, BySlug)
    return c.json(await getPublicPage(c.var.ctx, slug, locale))
  })
  /** `?ids=<uuid>,<uuid>&locale=en` */
  .get('/media', async (c) => {
    const { ids, locale } = query(c, MediaIds)
    return c.json(await getPublicMedia(c.var.ctx, ids, locale))
  })
  /** Draft page for /preview: needs the read token and a signed, short-lived preview token. */
  .get('/preview', async c => c.json(await getPreviewPage(c.var.ctx, query(c, PreviewQuery).token, c.var.runtime.config.APP_SECRET)))
  /** Items of a data source for a data block, and how to show their fields: `?parameters=<json>&locale=en` (0013). */
  .get('/data/:name', async (c) => {
    const { parameters, locale } = query(c, DataQuery)
    const name = param(c, 'name')
    return c.json({ items: await resolveDataSource(c.var.ctx, name, parameters, { locale }), fields: await dataSourceShape(c.var.ctx, name) })
  })
  /** Published entries of a collection with `publicApi` (404 otherwise). `where`, `sort`, pagination like the admin API. */
  .get('/collections/:slug', async c => c.json(await listPublicEntries(c.var.ctx, param(c, 'slug'), query(c, PublicEntryListQuery))))
  /** One published entry by id or by the collection's slug field (`?locale=en`: translated slugs and text). */
  .get('/collections/:slug/:idOrSlug', async c => c.json(await getPublicEntry(c.var.ctx, param(c, 'slug'), param(c, 'idOrSlug'), query(c, Locale))))

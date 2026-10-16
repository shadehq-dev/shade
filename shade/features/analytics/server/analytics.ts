import { randomBytes } from 'node:crypto'
import { and, asc, count, desc, eq, gte, lt, ne, sql } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import { tables, type DbOrTx } from '../../../platform/db'
import { conflict, notFound, parseInput } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { recordAudit, SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { addDays, localParts } from '../../../platform/time'
import { readServiceSettings, writeServiceSettings } from '../../services/server/settings'
import { readSiteSettings } from '../../settings/server/settings'
import { AnalyticsHit, AnalyticsQuery, AnalyticsSettings, CreateAnalyticsSiteInput, type AnalyticsReport, type AnalyticsSite } from '../shared/analytics'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data'
import { registerService } from '../../services/server'

/*
 * Site analytics (decision 0012). The site's script reports a page view (`recordHit`, public); editors read the
 * totals (`getAnalytics`). Privacy by construction:
 * - no cookies; no IP address or browser string is stored;
 * - a visitor is recognised for one day by a keyed hash of IP, browser and the date, so not across days; those
 *   hashes are deleted the next day;
 * - bots are not counted; browsers that ask not to be tracked are not counted (the script checks).
 * Days are days in the site's time zone (site setting `timeZone`, Europe/Amsterdam by default).
 */

const SERVICE = 'analytics'

/** True when the site counts page views. */
export async function isAnalyticsOn(db: DbOrTx): Promise<boolean> {
  return AnalyticsSettings.safeParse((await readServiceSettings(db, SERVICE)).settings).data?.enabled ?? false
}

registerService({ name: SERVICE, enabled: isAnalyticsOn })

/**
 * Switches analytics on or off. Permission `settings.update`. The site rebuilds: its script is only included
 * while analytics are on. Counts stay when switched off.
 */
export async function updateAnalyticsSettings(ctx: ServiceContext, input: z.input<typeof AnalyticsSettings>): Promise<AnalyticsSettings> {
  assertCan(ctx.actor, 'settings.update')
  const settings = parseInput(AnalyticsSettings, input)
  await ctx.db.transaction(async (tx) => {
    await writeServiceSettings(tx, ctx, SERVICE, settings, {})
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'service', targetId: SERVICE, summary: `Switched analytics ${settings.enabled ? 'on' : 'off'}` })
  })
  ctx.deploy.request(`Analytics switched ${settings.enabled ? 'on' : 'off'}`, ctx.actor?.id)
  return settings
}

const BOTS = /bot|crawl|spider|slurp|preview|monitor|headless|lighthouse|curl|wget|python|httpclient|facebookexternalhit/i

/**
 * Counts one page view. **Public**: no permission check. Ignored (without error) for bots and without a way to hash
 * (no vault), and:
 * - SHADE's own site (no `site`): while analytics are off, and for paths that are not the site's pages;
 * - another site (`site`, its key; decision 0041): unless the key is registered and the request comes from that
 *   site's origin (`client.origin`, the browser's `Origin` header).
 */
export async function recordHit(ctx: ServiceContext, input: z.input<typeof AnalyticsHit>, client: { ip: string | null, userAgent: string | null, origin?: string | null }, now = new Date()): Promise<void> {
  const hit = parseInput(AnalyticsHit, input)
  if (!ctx.vault || !client.userAgent || BOTS.test(client.userAgent)) return
  const path = hit.path.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/'
  if (!path.startsWith('/')) return

  const settings = await readSiteSettings(ctx.db)
  let site = ''
  let ownHost: string
  if (hit.site) {
    const [registered] = await ctx.db.select().from(tables.analyticsSites).where(eq(tables.analyticsSites.key, hit.site))
    if (!registered || !client.origin || client.origin !== registered.origin) return
    site = registered.id
    ownHost = new URL(registered.origin).hostname.toLowerCase()
  } else {
    if (/^\/(preview|account|pagefind|_astro|_server-islands)(\/|$)/.test(path)) return
    if (!await isAnalyticsOn(ctx.db)) return
    // Only addresses the site has (its published pages and item pages, `public_paths`): scripted hits cannot add
    // made-up paths. Until the first publish fills that list, every path counts.
    const [paths] = await ctx.db.select({ total: count(), known: count(sql`case when ${tables.publicPaths.path} = ${path} then 1 end`) }).from(tables.publicPaths)
    if (paths && paths.total > 0 && paths.known === 0) return
    ownHost = new URL(settings.siteUrl).hostname.toLowerCase()
  }

  const day = localParts(now, settings.timeZone).date
  const hash = ctx.vault.hash(`analytics|${site}|${day}|${client.ip ?? ''}|${client.userAgent}`)
  let referrer: string | null = null
  try {
    const host = hit.referrer ? new URL(hit.referrer).hostname.toLowerCase() : ''
    if (host && host !== ownHost) referrer = host.replace(/^www\./, '').slice(0, 253)
  } catch {
    // Not a URL: no referrer.
  }

  await ctx.db.transaction(async (tx) => {
    const seen = async (scope: string) => (await tx.insert(tables.analyticsSeen).values({ site, day, hash, path: scope }).onConflictDoNothing().returning()).length > 0
    for (const scope of ['', path]) {
      const isNew = await seen(scope)
      await tx.insert(tables.analyticsDaily).values({ site, day, path: scope, views: 1, visitors: isNew ? 1 : 0 })
        .onConflictDoUpdate({
          target: [tables.analyticsDaily.site, tables.analyticsDaily.day, tables.analyticsDaily.path],
          set: { views: sql`${tables.analyticsDaily.views} + 1`, visitors: sql`${tables.analyticsDaily.visitors} + ${isNew ? 1 : 0}` }
        })
    }
    if (referrer) {
      await tx.insert(tables.analyticsReferrers).values({ site, day, host: referrer, views: 1 })
        .onConflictDoUpdate({ target: [tables.analyticsReferrers.site, tables.analyticsReferrers.day, tables.analyticsReferrers.host], set: { views: sql`${tables.analyticsReferrers.views} + 1` } })
    }
    if (site) await tx.update(tables.analyticsSites).set({ lastHitAt: now }).where(eq(tables.analyticsSites.id, site))
    // Yesterday's hashes are no longer needed: a visitor is only recognised within one day.
    await tx.delete(tables.analyticsSeen).where(lt(tables.analyticsSeen.day, day))
  })
}

/**
 * Page views, visitors, top pages and referrers of the last 7, 30 or 90 days, of SHADE's own site or a registered
 * one (`site`). Permission `site.read`. NOT_FOUND for an unknown site.
 */
export async function getAnalytics(ctx: ServiceContext, query: z.input<typeof AnalyticsQuery>, now = new Date()): Promise<AnalyticsReport> {
  assertCan(ctx.actor, 'site.read')
  const { days, site: siteId } = parseInput(AnalyticsQuery, query)
  const [registered] = siteId ? await ctx.db.select().from(tables.analyticsSites).where(eq(tables.analyticsSites.id, siteId)) : []
  if (siteId && !registered) throw notFound('Site not found')
  const site = registered?.id ?? ''
  const today = localParts(now, (await readSiteSettings(ctx.db)).timeZone).date
  const from = addDays(today, -(days - 1))
  const inPeriod = and(eq(tables.analyticsDaily.site, site), gte(tables.analyticsDaily.day, from))

  const [totals, pages, referrers] = await Promise.all([
    ctx.db.select({ day: tables.analyticsDaily.day, views: tables.analyticsDaily.views, visitors: tables.analyticsDaily.visitors })
      .from(tables.analyticsDaily).where(and(inPeriod, eq(tables.analyticsDaily.path, ''))),
    ctx.db.select({
      path: tables.analyticsDaily.path,
      views: sql<number>`sum(${tables.analyticsDaily.views})::int`,
      visitors: sql<number>`sum(${tables.analyticsDaily.visitors})::int`
    }).from(tables.analyticsDaily).where(and(inPeriod, ne(tables.analyticsDaily.path, '')))
      .groupBy(tables.analyticsDaily.path).orderBy(desc(sql`sum(${tables.analyticsDaily.views})`)).limit(20),
    ctx.db.select({ host: tables.analyticsReferrers.host, views: sql<number>`sum(${tables.analyticsReferrers.views})::int` })
      .from(tables.analyticsReferrers).where(and(eq(tables.analyticsReferrers.site, site), gte(tables.analyticsReferrers.day, from)))
      .groupBy(tables.analyticsReferrers.host).orderBy(desc(sql`sum(${tables.analyticsReferrers.views})`)).limit(10)
  ])

  const byDay = new Map(totals.map(row => [row.day, row]))
  const daily = Array.from({ length: days }, (_, index) => {
    const day = addDays(from, index)
    const row = byDay.get(day)
    return { day, views: row?.views ?? 0, visitors: row?.visitors ?? 0 }
  })
  return {
    site: registered ? { id: registered.id, name: registered.name } : null,
    enabled: await isAnalyticsOn(ctx.db),
    days,
    // Visitors per day add up: someone who came on two days counts twice (they are not recognised across days).
    totals: { views: daily.reduce((sum, row) => sum + row.views, 0), visitors: daily.reduce((sum, row) => sum + row.visitors, 0) },
    daily,
    pages,
    referrers
  }
}

// ── Other sites (decision 0041) ─────────────────────────────────────────────────────────────────────────────

type SiteRow = typeof tables.analyticsSites.$inferSelect

function siteOf(row: SiteRow, publicUrl: string | undefined): AnalyticsSite {
  const script = `${(publicUrl ?? '').replace(/\/+$/, '')}/api/v1/visitor/analytics/script.js`
  return {
    id: row.id,
    name: row.name,
    origin: row.origin,
    key: row.key,
    snippet: `<script defer src="${script}" data-site="${row.key}"></script>`,
    createdAt: row.createdAt.toISOString(),
    lastHitAt: row.lastHitAt?.toISOString() ?? null
  }
}

/** The sites whose page views SHADE counts besides its own. Permission `site.read`. */
export async function listAnalyticsSites(ctx: ServiceContext): Promise<AnalyticsSite[]> {
  assertCan(ctx.actor, 'site.read')
  const rows = await ctx.db.select().from(tables.analyticsSites).orderBy(asc(tables.analyticsSites.name))
  return rows.map(row => siteOf(row, ctx.publicUrl))
}

/**
 * Registers another site: its name and address (only the origin is kept), with a new key for its script tag.
 * Permission `settings.update`. CONFLICT when the address is registered already. Audit `settings.update`.
 */
export async function createAnalyticsSite(ctx: ServiceContext, input: z.input<typeof CreateAnalyticsSiteInput>): Promise<AnalyticsSite> {
  assertCan(ctx.actor, 'settings.update')
  const { name, address } = parseInput(CreateAnalyticsSiteInput, input)
  const origin = new URL(address).origin
  const [taken] = await ctx.db.select({ id: tables.analyticsSites.id }).from(tables.analyticsSites).where(eq(tables.analyticsSites.origin, origin))
  if (taken) throw conflict('This site is counted already')
  const row = await ctx.db.transaction(async (tx) => {
    const [created] = await tx.insert(tables.analyticsSites).values({ name, origin, key: `site_${randomBytes(12).toString('base64url')}`, createdBy: ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null }).returning()
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'analytics_site', targetId: created!.id, summary: `Started counting page views of ${name} (${origin})` })
    return created!
  })
  return siteOf(row, ctx.publicUrl)
}

/** Stops counting a site and deletes its counts. Permission `settings.update`. NOT_FOUND. Audit `settings.update`. */
export async function deleteAnalyticsSite(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  await ctx.db.transaction(async (tx) => {
    const [deleted] = await tx.delete(tables.analyticsSites).where(eq(tables.analyticsSites.id, id)).returning()
    if (!deleted) throw notFound('Site not found')
    for (const table of [tables.analyticsDaily, tables.analyticsSeen, tables.analyticsReferrers]) await tx.delete(table).where(eq(table.site, id))
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'analytics_site', targetId: id, summary: `Stopped counting page views of ${deleted.name} and deleted its counts` })
  })
}

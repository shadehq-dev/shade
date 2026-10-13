import { and, count, desc, eq, gte, lt, ne, sql } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import { tables, type DbOrTx } from '../../../platform/db'
import { parseInput } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { recordAudit } from '../../audit/server/audit'
import { addDays, localParts } from '../../scheduling/server/time'
import { readServiceSettings, writeServiceSettings } from '../../services/server/settings'
import { readSiteSettings } from '../../settings/server/settings'
import { AnalyticsHit, AnalyticsQuery, AnalyticsSettings, type AnalyticsReport } from '../shared/analytics'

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
 * Counts one page view. **Public**: no permission check. Ignored (without error) while analytics are off, for
 * bots, for paths that are not the site's pages, and without a way to hash (no vault).
 */
export async function recordHit(ctx: ServiceContext, input: z.input<typeof AnalyticsHit>, client: { ip: string | null, userAgent: string | null }, now = new Date()): Promise<void> {
  const hit = parseInput(AnalyticsHit, input)
  if (!ctx.vault || !client.userAgent || BOTS.test(client.userAgent)) return
  const path = hit.path.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/'
  if (!path.startsWith('/') || /^\/(preview|account|pagefind|_astro|_server-islands)(\/|$)/.test(path)) return
  if (!await isAnalyticsOn(ctx.db)) return
  // Only addresses the site has (its published pages and item pages, `public_paths`): scripted hits cannot add
  // made-up paths. Until the first publish fills that list, every path counts.
  const [paths] = await ctx.db.select({ total: count(), known: count(sql`case when ${tables.publicPaths.path} = ${path} then 1 end`) }).from(tables.publicPaths)
  if (paths && paths.total > 0 && paths.known === 0) return

  const site = await readSiteSettings(ctx.db)
  const day = localParts(now, site.timeZone).date
  const hash = ctx.vault.hash(`analytics|${day}|${client.ip ?? ''}|${client.userAgent}`)
  let referrer: string | null = null
  try {
    const host = hit.referrer ? new URL(hit.referrer).hostname.toLowerCase() : ''
    if (host && host !== new URL(site.siteUrl).hostname.toLowerCase()) referrer = host.replace(/^www\./, '').slice(0, 253)
  } catch {
    // Not a URL: no referrer.
  }

  await ctx.db.transaction(async (tx) => {
    const seen = async (scope: string) => (await tx.insert(tables.analyticsSeen).values({ day, hash, path: scope }).onConflictDoNothing().returning()).length > 0
    for (const scope of ['', path]) {
      const isNew = await seen(scope)
      await tx.insert(tables.analyticsDaily).values({ day, path: scope, views: 1, visitors: isNew ? 1 : 0 })
        .onConflictDoUpdate({
          target: [tables.analyticsDaily.day, tables.analyticsDaily.path],
          set: { views: sql`${tables.analyticsDaily.views} + 1`, visitors: sql`${tables.analyticsDaily.visitors} + ${isNew ? 1 : 0}` }
        })
    }
    if (referrer) {
      await tx.insert(tables.analyticsReferrers).values({ day, host: referrer, views: 1 })
        .onConflictDoUpdate({ target: [tables.analyticsReferrers.day, tables.analyticsReferrers.host], set: { views: sql`${tables.analyticsReferrers.views} + 1` } })
    }
    // Yesterday's hashes are no longer needed: a visitor is only recognised within one day.
    await tx.delete(tables.analyticsSeen).where(lt(tables.analyticsSeen.day, day))
  })
}

/** Page views, visitors, top pages and referrers of the last 7, 30 or 90 days. Permission `pages.read`. */
export async function getAnalytics(ctx: ServiceContext, query: z.input<typeof AnalyticsQuery>, now = new Date()): Promise<AnalyticsReport> {
  assertCan(ctx.actor, 'pages.read')
  const { days } = parseInput(AnalyticsQuery, query)
  const today = localParts(now, (await readSiteSettings(ctx.db)).timeZone).date
  const from = addDays(today, -(days - 1))
  const inPeriod = gte(tables.analyticsDaily.day, from)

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
      .from(tables.analyticsReferrers).where(gte(tables.analyticsReferrers.day, from))
      .groupBy(tables.analyticsReferrers.host).orderBy(desc(sql`sum(${tables.analyticsReferrers.views})`)).limit(10)
  ])

  const byDay = new Map(totals.map(row => [row.day, row]))
  const daily = Array.from({ length: days }, (_, index) => {
    const day = addDays(from, index)
    const row = byDay.get(day)
    return { day, views: row?.views ?? 0, visitors: row?.visitors ?? 0 }
  })
  return {
    enabled: await isAnalyticsOn(ctx.db),
    days,
    // Visitors per day add up: someone who came on two days counts twice (they are not recognised across days).
    totals: { views: daily.reduce((sum, row) => sum + row.views, 0), visitors: daily.reduce((sum, row) => sum + row.visitors, 0) },
    daily,
    pages,
    referrers
  }
}

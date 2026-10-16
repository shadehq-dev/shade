import { and, eq, inArray } from 'drizzle-orm'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { recordAudit, SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { hasAddresses, languagesOf, publicAddresses } from '../../publishing/server'
import { readSiteSettings } from '../../settings/server'
import { clearRedirect, putRedirect } from './redirects'
import { onCoreEvent } from '../../../platform/events'

/*
 * Moved addresses (decision 0012). The CMS remembers where every page and item page was last public, per
 * language (`public_paths`). After a publish it compares that with where they are now:
 * - one that moved gets a redirect from its old path (301), unless another page lives there now;
 * - a path that is a page again keeps no redirect.
 * This covers translated slugs, renamed items (posts) and a template whose item address changed, alike.
 * Pages and items that went offline keep their last path, so republishing them under a new slug redirects too.
 */

/** Follows moved pages and item pages with redirects. Runs as the system (it reads every public page). */
export async function followPublicPaths(ctx: ServiceContext): Promise<void> {
  // The caller's context with the system as actor; the rest is read through, only when used.
  const system = Object.create(ctx, { actor: { value: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'System' } } }) as ServiceContext
  const current = await publicAddresses(system, languagesOf(await readSiteSettings(ctx.db)))
  const live = new Set(current.map(page => page.path))
  let changed = false
  await ctx.db.transaction(async (tx) => {
    const stored = new Map((await tx.select().from(tables.publicPaths)).map(row => [row.key, row.path]))
    for (const page of current) {
      const key = `${page.id}:${page.locale}`
      const before = stored.get(key)
      if (before === page.path) continue
      await clearRedirect(tx, page.path)
      if (before === undefined || live.has(before)) continue
      const [existing] = await tx.select().from(tables.redirects).where(and(eq(tables.redirects.fromPath, before), eq(tables.redirects.toPath, page.path)))
      if (existing) continue
      const isPage = page.collection === 'pages'
      const redirect = await putRedirect(tx, ctx, { from: before, to: page.path, status: 301, source: isPage ? 'page' : 'item', note: page.title })
      await recordAudit(tx, ctx, { action: 'redirects.manage', targetType: 'redirect', targetId: redirect.id, summary: `Redirected ${before} to ${page.path} (${isPage ? 'page' : 'item'} moved)`, meta: { [isPage ? 'pageId' : 'itemId']: page.id } })
      changed = true
    }
    if (current.length) {
      const rows = current.map(page => ({ key: `${page.id}:${page.locale}`, path: page.path }))
      for (let at = 0; at < rows.length; at += 500) {
        const batch = rows.slice(at, at + 500)
        await tx.delete(tables.publicPaths).where(inArray(tables.publicPaths.key, batch.map(row => row.key)))
        await tx.insert(tables.publicPaths).values(batch)
      }
    }
  })
  if (changed) ctx.deploy.request('Redirects for moved pages', ctx.actor?.id)
}

// An entry with an address moved when its slug changed (decision 0021): entries says it published. Pages follow
// their renames in the pages service first, then call this themselves.
onCoreEvent('entry.published', async (ctx, { collection }) => {
  if (collection !== 'pages' && hasAddresses(collection)) await followPublicPaths(ctx)
})

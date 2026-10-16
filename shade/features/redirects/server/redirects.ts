import { and, count, desc, eq, ilike, ne, or, sql } from 'drizzle-orm'
import type * as z from 'zod'
import type { Paginated } from '../../../platform/common'
import type { ServiceContext } from '../../../platform/context'
import type { DbOrTx } from '../../../platform/db'
import { conflict, notFound, parseInput, validation } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { likePattern, normalizeUuid, pageOf, toIso } from '../../../platform/service-helpers'
import { recordAudit, SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { listPublicPages } from '../../publishing/server/public'
import { CreateRedirectInput, RedirectListQuery, RedirectPath, type Redirect } from '../shared/redirects'
import { redirects as redirectsTable } from './redirects.sql'

/*
 * Redirects (decision 0012). Paths are normalised (no trailing slash). There are no chains: whenever a path gets
 * a redirect, redirects pointing at it are pointed further, and a path that becomes a page again loses its
 * redirect.
 */

type Row = typeof redirectsTable.$inferSelect

const toRedirect = (row: Row, live?: Set<string>): Redirect => ({
  id: row.id,
  from: row.fromPath,
  to: row.toPath,
  status: row.status as 301 | 302,
  source: row.source as Redirect['source'],
  note: row.note,
  targetOffline: !!live && row.toPath.startsWith('/') && !live.has(row.toPath) && !SITE_ROUTE.test(row.toPath),
  createdAt: toIso(row.createdAt)
})

/** Site paths that are not pages: the account page, in any language. */
const SITE_ROUTE = /^(\/[a-z]{2}(-[a-z]{2})?)?\/account$/

const userIdOf = (ctx: ServiceContext) => (ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null)

/** The paths of every published page and item page, in every language (read as the system). */
async function livePaths(ctx: ServiceContext): Promise<Set<string>> {
  const system = Object.create(ctx, { actor: { value: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'System' } } }) as ServiceContext
  return new Set((await listPublicPages(system)).map(page => page.path))
}

/**
 * Redirects, newest first; `search` matches either path. Each says whether its target is a site path without a
 * published page (`targetOffline`). Permission: `redirects.read`.
 */
export async function listRedirects(ctx: ServiceContext, query: z.input<typeof RedirectListQuery>): Promise<Paginated<Redirect>> {
  assertCan(ctx.actor, 'redirects.read')
  const parsed = parseInput(RedirectListQuery, query)
  const where = parsed.search
    ? or(ilike(redirectsTable.fromPath, likePattern(parsed.search)), ilike(redirectsTable.toPath, likePattern(parsed.search)))
    : undefined
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(redirectsTable).where(where).orderBy(desc(redirectsTable.createdAt)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(redirectsTable).where(where)
  ])
  const live = rows.length ? await livePaths(ctx) : new Set<string>()
  return { items: rows.map(row => toRedirect(row, live)), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/** Every redirect, for the site build (read token, `site.read`). */
export async function listPublicRedirects(ctx: ServiceContext): Promise<{ from: string, to: string, status: 301 | 302 }[]> {
  assertCan(ctx.actor, 'site.read')
  const rows = await ctx.db.select().from(redirectsTable).orderBy(redirectsTable.fromPath)
  return rows.map(row => ({ from: row.fromPath, to: row.toPath, status: row.status as 301 | 302 }))
}

/**
 * Adds or replaces the redirect of `from`, inside the caller's transaction, keeping the set chain-free:
 * redirects to `from` now go to `to` directly. Refuses loops (`to` redirecting back to `from`).
 */
export async function putRedirect(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: { from: string, to: string, status: 301 | 302, source: Redirect['source'], note?: string | null }
): Promise<Row> {
  if (input.from === input.to) throw validation('Invalid input', [{ path: 'to', message: 'A path cannot redirect to itself' }])
  const [onward] = await tx.select().from(redirectsTable).where(eq(redirectsTable.fromPath, input.to))
  if (onward?.toPath === input.from) throw conflict(`${input.to} already redirects to ${input.from}`)
  const to = onward ? onward.toPath : input.to
  const [row] = await tx.insert(redirectsTable)
    .values({ fromPath: input.from, toPath: to, status: input.status, source: input.source, note: input.note ?? null, createdBy: userIdOf(ctx) })
    .onConflictDoUpdate({ target: redirectsTable.fromPath, set: { toPath: to, status: input.status, source: input.source, note: input.note ?? null, createdBy: userIdOf(ctx), createdAt: new Date() } })
    .returning()
  // No chains: what pointed at `from` now points where `from` goes. For a plugin being switched off, the old target
  // (its item page) is remembered, so switching it on again can put it back.
  await tx.update(redirectsTable)
    .set({ toPath: to, ...(input.source === 'plugin' ? { repointedFrom: sql`coalesce(${redirectsTable.repointedFrom}, ${input.from})` } : {}) })
    .where(and(eq(redirectsTable.toPath, input.from), ne(redirectsTable.id, row!.id)))
  return row!
}

/** A path that is a page again keeps no redirect (inside the caller's transaction). */
export async function clearRedirect(tx: DbOrTx, path: string): Promise<void> {
  await tx.delete(redirectsTable).where(eq(redirectsTable.fromPath, path))
}

/**
 * Adds a redirect by hand. Permission: `redirects.manage`. Replaces an existing one for the same path (that is how
 * the screen edits one). VALIDATION when a published page lives at `from`: the site would ignore the redirect.
 * Audit `redirects.manage`; the site rebuilds.
 */
export async function createRedirect(ctx: ServiceContext, input: z.input<typeof CreateRedirectInput>): Promise<Redirect> {
  assertCan(ctx.actor, 'redirects.manage')
  const parsed = parseInput(CreateRedirectInput, input)
  const live = await livePaths(ctx)
  if (live.has(parsed.from)) throw validation('Invalid input', [{ path: 'from', message: 'A published page lives at this path: change or unpublish the page first' }])
  const row = await ctx.db.transaction(async (tx) => {
    const saved = await putRedirect(tx, ctx, { ...parsed, source: 'manual' })
    await recordAudit(tx, ctx, { action: 'redirects.manage', targetType: 'redirect', targetId: saved.id, summary: `Redirected ${saved.fromPath} to ${saved.toPath}` })
    return saved
  })
  ctx.deploy.request(`Redirect ${row.fromPath}`, ctx.actor.id)
  return toRedirect(row, live)
}

/** Removes a redirect. Permission: `redirects.manage`. NOT_FOUND. Audited; the site rebuilds. */
export async function deleteRedirect(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'redirects.manage')
  const key = normalizeUuid(id)
  const row = await ctx.db.transaction(async (tx) => {
    const [deleted] = key ? await tx.delete(redirectsTable).where(eq(redirectsTable.id, key)).returning() : []
    if (!deleted) throw notFound('Redirect not found')
    await recordAudit(tx, ctx, { action: 'redirects.manage', targetType: 'redirect', targetId: deleted.id, summary: `Removed the redirect of ${deleted.fromPath}` })
    return deleted
  })
  ctx.deploy.request(`Redirect ${row.fromPath} removed`, ctx.actor.id)
}

/** `/` + slug, normalised like a redirect path. */
export const pagePath = (slug: string) => RedirectPath.parse(slug ? `/${slug}` : '/')

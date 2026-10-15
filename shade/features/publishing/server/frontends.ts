import { asc, eq, isNotNull } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import { tables, type DbOrTx } from '../../../platform/db'
import { conflict, notFound, parseInput } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { postWebhook } from '../../../platform/webhooks'
import { recordAudit } from '../../audit/server/audit'
import { FrontendInput, type Frontend } from '../shared/frontends'

/*
 * More than one frontend (decision 0041): sites besides SHADE's own that show its content. Admins list them in the
 * settings; the visitor routes accept their origins (CORS) and every rebuild calls their deploy webhooks too.
 */

type Row = typeof tables.frontends.$inferSelect

function frontendOf(row: Row): Frontend {
  return {
    id: row.id,
    name: row.name,
    origin: row.origin,
    deployWebhookUrl: row.deployWebhookUrl,
    lastDeploy: row.lastDeployAt ? { at: row.lastDeployAt.toISOString(), ok: row.lastDeployOk ?? false, error: row.lastDeployError } : null,
    createdAt: row.createdAt.toISOString()
  }
}

/** Every frontend. Permission `settings.read`. */
export async function listFrontends(ctx: ServiceContext): Promise<Frontend[]> {
  assertCan(ctx.actor, 'settings.read')
  return (await ctx.db.select().from(tables.frontends).orderBy(asc(tables.frontends.name))).map(frontendOf)
}

/** The frontends' origins, for the visitor routes' CORS. No permission check: never sent out. */
export async function frontendOrigins(db: DbOrTx): Promise<string[]> {
  return (await db.select({ origin: tables.frontends.origin }).from(tables.frontends)).map(row => row.origin)
}

async function checkOrigin(ctx: ServiceContext, origin: string, except?: string): Promise<void> {
  const [taken] = await ctx.db.select({ id: tables.frontends.id }).from(tables.frontends).where(eq(tables.frontends.origin, origin))
  if (taken && taken.id !== except) throw conflict('This frontend is listed already')
}

/** Adds a frontend. Permission `settings.update`. CONFLICT for an address listed already. Audit `settings.update`. */
export async function createFrontend(ctx: ServiceContext, input: z.input<typeof FrontendInput>): Promise<Frontend> {
  assertCan(ctx.actor, 'settings.update')
  const { name, address, deployWebhookUrl } = parseInput(FrontendInput, input)
  const origin = new URL(address).origin
  await checkOrigin(ctx, origin)
  const row = await ctx.db.transaction(async (tx) => {
    const [created] = await tx.insert(tables.frontends).values({ name, origin, deployWebhookUrl }).returning()
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'frontend', targetId: created!.id, summary: `Added the frontend ${name} (${origin})` })
    return created!
  })
  return frontendOf(row)
}

/** Changes a frontend. Permission `settings.update`. NOT_FOUND; CONFLICT for an address listed already. */
export async function updateFrontend(ctx: ServiceContext, id: string, input: z.input<typeof FrontendInput>): Promise<Frontend> {
  assertCan(ctx.actor, 'settings.update')
  const { name, address, deployWebhookUrl } = parseInput(FrontendInput, input)
  const origin = new URL(address).origin
  await checkOrigin(ctx, origin, id)
  const row = await ctx.db.transaction(async (tx) => {
    const [updated] = await tx.update(tables.frontends).set({ name, origin, deployWebhookUrl }).where(eq(tables.frontends.id, id)).returning()
    if (!updated) throw notFound('Frontend not found')
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'frontend', targetId: id, summary: `Changed the frontend ${name} (${origin})` })
    return updated
  })
  return frontendOf(row)
}

/** Removes a frontend. Permission `settings.update`. NOT_FOUND. Audit `settings.update`. */
export async function deleteFrontend(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  await ctx.db.transaction(async (tx) => {
    const [deleted] = await tx.delete(tables.frontends).where(eq(tables.frontends.id, id)).returning()
    if (!deleted) throw notFound('Frontend not found')
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'frontend', targetId: id, summary: `Removed the frontend ${deleted.name}` })
  })
}

/**
 * Calls every frontend's deploy webhook (POST, 10 seconds each, `postWebhook`: no redirects, no internal addresses)
 * and keeps the outcome on the frontend. Called by the
 * deploy trigger with each rebuild; never throws.
 */
export async function deployFrontends(db: DbOrTx, fetchImpl: typeof fetch = globalThis.fetch, resolve?: (host: string) => Promise<string[]>): Promise<void> {
  const rows = await db.select().from(tables.frontends).where(isNotNull(tables.frontends.deployWebhookUrl)).catch(() => [])
  await Promise.all(rows.map(async (row) => {
    // Another site's webhook is somewhere on the internet, never inside the server's own network.
    const { ok, error } = await postWebhook(row.deployWebhookUrl!, { allowInternal: false, fetch: fetchImpl, ...(resolve ? { resolve } : {}) })
    await db.update(tables.frontends).set({ lastDeployAt: new Date(), lastDeployOk: ok, lastDeployError: error }).where(eq(tables.frontends.id, row.id)).catch(() => {})
  }))
}

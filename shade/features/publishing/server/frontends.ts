import { asc, eq, isNotNull } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../kernel/context'
import { announce } from '../../../kernel/coordination/follow'
import type { DbOrTx } from '../../../kernel/db'
import { conflict, notFound, parseInput, validation } from '../../../kernel/errors'
import { assertCan } from '../../../kernel/permissions'
import type { OutboundSeams } from '../../../kernel/outbound'
import { isMaskedWebhook, maskWebhook, postWebhook } from '../../../kernel/webhooks'
import { recordAudit } from '../../audit/server'
import { buildHookProblem, FrontendInput, type Frontend } from '../shared/frontends'
import { frontends as frontendsTable } from './frontends.sql'

/*
 * More than one frontend (decision 0017): sites besides SHADE's own that show its content. Admins list them in the
 * settings; the user API's routes accept their origins (CORS) and every rebuild calls their deploy webhooks too.
 */

type Row = typeof frontendsTable.$inferSelect

function frontendOf(row: Row): Frontend {
  return {
    id: row.id,
    name: row.name,
    origin: row.origin,
    // Its path usually holds a token: shown masked, and sending the mask back keeps it (as the site settings' webhook).
    deployWebhookUrl: maskWebhook(row.deployWebhookUrl),
    deployWebhookProblem: row.deployWebhookUrl ? buildHookProblem(row.deployWebhookUrl) : null,
    lastDeploy: row.lastDeployAt ? { at: row.lastDeployAt.toISOString(), ok: row.lastDeployOk ?? false, error: row.lastDeployError } : null,
    createdAt: row.createdAt.toISOString()
  }
}

/** Every frontend. Permission `settings.read`. */
export async function listFrontends(ctx: ServiceContext): Promise<Frontend[]> {
  assertCan(ctx.actor, 'settings.read')
  return (await ctx.db.select().from(frontendsTable).orderBy(asc(frontendsTable.name))).map(frontendOf)
}

/** The frontends' origins, for the user API's CORS. No permission check: never sent out. */
export async function frontendOrigins(db: DbOrTx): Promise<string[]> {
  return (await db.select({ origin: frontendsTable.origin }).from(frontendsTable)).map(row => row.origin)
}

async function checkOrigin(ctx: ServiceContext, origin: string, except?: string): Promise<void> {
  const [taken] = await ctx.db.select({ id: frontendsTable.id }).from(frontendsTable).where(eq(frontendsTable.origin, origin))
  if (taken && taken.id !== except) throw conflict('This frontend is listed already')
}

/** Adds a frontend. Permission `settings.update`. CONFLICT for an address listed already. Audit `settings.update`. */
export async function createFrontend(ctx: ServiceContext, input: z.input<typeof FrontendInput>): Promise<Frontend> {
  assertCan(ctx.actor, 'settings.update')
  const { name, address, deployWebhookUrl } = parseInput(FrontendInput, input)
  const origin = new URL(address).origin
  await checkOrigin(ctx, origin)
  const row = await ctx.db.transaction(async (tx) => {
    const [created] = await tx.insert(frontendsTable).values({ name, origin, deployWebhookUrl }).returning()
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'frontend', targetId: created!.id, summary: `Added the frontend ${name} (${origin})` })
    return created!
  })
  // Every container reads the frontends' origins again (CORS on the user API's routes; decision 0003 point 3).
  announce(ctx, 'site', 'frontends')
  return frontendOf(row)
}

/** Changes a frontend. Permission `settings.update`. NOT_FOUND; CONFLICT for an address listed already. */
export async function updateFrontend(ctx: ServiceContext, id: string, input: z.input<typeof FrontendInput>): Promise<Frontend> {
  assertCan(ctx.actor, 'settings.update')
  const { name, address, deployWebhookUrl } = parseInput(FrontendInput, input)
  const origin = new URL(address).origin
  await checkOrigin(ctx, origin, id)
  const row = await ctx.db.transaction(async (tx) => {
    // The mask sent back keeps the stored build hook: it must pass the same rule as a new one (a plain-http address
    // stored before build hooks had to be https is refused here, until it is changed or cleared).
    if (isMaskedWebhook(input.deployWebhookUrl)) {
      const [stored] = await tx.select({ url: frontendsTable.deployWebhookUrl }).from(frontendsTable).where(eq(frontendsTable.id, id))
      if (stored?.url && buildHookProblem(stored.url)) {
        throw validation('Invalid input', [{ path: 'deployWebhookUrl', message: 'A build hook must start with https://' }])
      }
    }
    const [updated] = await tx.update(frontendsTable)
      .set({ name, origin, ...(isMaskedWebhook(input.deployWebhookUrl) ? {} : { deployWebhookUrl }) })
      .where(eq(frontendsTable.id, id))
      .returning()
    if (!updated) throw notFound('Frontend not found')
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'frontend', targetId: id, summary: `Changed the frontend ${name} (${origin})` })
    return updated
  })
  announce(ctx, 'site', 'frontends')
  return frontendOf(row)
}

/** Removes a frontend. Permission `settings.update`. NOT_FOUND. Audit `settings.update`. */
export async function deleteFrontend(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  await ctx.db.transaction(async (tx) => {
    const [deleted] = await tx.delete(frontendsTable).where(eq(frontendsTable.id, id)).returning()
    if (!deleted) throw notFound('Frontend not found')
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'frontend', targetId: id, summary: `Removed the frontend ${deleted.name}` })
  })
  announce(ctx, 'site', 'frontends')
}

/**
 * Calls every frontend's build hook (POST, 10 seconds each, `postWebhook`: https and public addresses only, the rule
 * the input schema saves by; the connection pinned to the checked address; a redirect is never followed and says where
 * it points) and keeps the outcome on the frontend. Called by the deploy trigger with each rebuild; never throws.
 * `network`: stand-ins for the network (tests); `onFailure` hears each failure (the deploy trigger puts it in the error
 * log).
 */
export async function deployFrontends(db: DbOrTx, network: OutboundSeams = {}, onFailure?: (name: string, error: string) => Promise<void>): Promise<void> {
  const rows = await db.select().from(frontendsTable).where(isNotNull(frontendsTable.deployWebhookUrl)).catch(() => [])
  await Promise.all(rows.map(async (row) => {
    // Another site's build hook is somewhere on the internet, never inside the server's own network.
    const { ok, error } = await postWebhook(row.deployWebhookUrl!, network)
    await db.update(frontendsTable).set({ lastDeployAt: new Date(), lastDeployOk: ok, lastDeployError: error }).where(eq(frontendsTable.id, row.id)).catch(() => {})
    if (!ok && onFailure) await onFailure(row.name, error ?? 'The build hook failed').catch(() => {})
  }))
}

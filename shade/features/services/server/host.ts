import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import { advisoryLock, type DbOrTx } from '../../../kernel/db/index.ts'
import { conflict, notFound, parseInput, serviceUnavailable, validation } from '../../../kernel/errors.ts'
import { ServiceHostError, type HostedService, type ServiceHost } from '../../../kernel/ports.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { deleteServiceToken, deleteServiceTokensOf, issueServiceToken, teamMembersOf } from '../../team/server/index.ts'
import { ServiceLogsQuery, ServiceMetricsQuery, ServiceName, type ServiceHostState, type ServiceLogs, type ServiceMetrics } from '../shared/services.ts'
import { services } from './services.sql.ts'

/*
 * The client's services on the host (decision 0002 point 14; shade-services plan step H5): `ctx.serviceHost`, the port the API sets
 * when `SHADE_SERVICES_URL` and `SHADE_SERVICES_TOKEN` are (its adapter, `apps/api/src/orchestrators/host.ts`).
 * Approving a service registers its declaration there and revoking takes it off (services.ts); an admin starts and
 * stops it from the Services screen (`services.manage`, audited `services.start` and `services.stop`). Without a host,
 * services can be approved, never run or called, and the screen says so.
 *
 * A service reaches SHADE with a token of its own (step H6): every start issues a new one and sends it with the start,
 * and the host gives it to the container as `SHADE_TOKEN`, beside `SHADE_API_URL`. Only its hash is kept here, so the
 * host gets it while it still exists, at the start; the old token goes once the host has the new one.
 */

/** Every change to services takes this lock, so an approval, a start and a revocation never cross. */
export const lockServices = (tx: DbOrTx) => advisoryLock(tx, 'services')

/**
 * A refusal or failure of the host as SHADE's error, by key (decision 0004 point 19): the host or the service could not be
 * reached or answered too late (UNAVAILABLE, recorded in the error log), the service is not on the host or not in a
 * state for it (CONFLICT), or the host refused the request (VALIDATION). The host's own words, English, are a value.
 */
export function hostRefusal(error: unknown, name: string): unknown {
  if (!(error instanceof ServiceHostError)) return error
  const message = error.message
  switch (error.code) {
    case 'UNREACHABLE': return serviceUnavailable({ key: 'services.errors.hostUnreachable', params: { message } }, `The host of the services could not be reached: ${message}`)
    case 'NOT_FOUND': return conflict({ key: 'services.errors.notOnHost', params: { name } }, `${name} is not on the host: start it from the Services screen`)
    case 'CONFLICT': return conflict({ key: 'services.errors.hostRefused', params: { name, message } }, `The host refused this for ${name}: ${message}`)
    case 'VALIDATION': return validation({ key: 'services.errors.hostRefused', params: { name, message } }, `The host refused this for ${name}: ${message}`)
    case 'TIMEOUT': return serviceUnavailable({ key: 'services.errors.serviceTimeout', params: { name } }, `${name} did not answer in time`)
    case 'BAD_GATEWAY': return serviceUnavailable({ key: 'services.errors.serviceFailed', params: { name, message } }, `${name} did not answer: ${message}`)
  }
}

/** The host, or CONFLICT when this instance has none. */
export function hostOf(ctx: ServiceContext): ServiceHost {
  if (!ctx.serviceHost) throw conflict({ key: 'services.errors.noHost' }, 'No host is set up for services: set SHADE_SERVICES_URL and SHADE_SERVICES_TOKEN')
  return ctx.serviceHost
}

/** An approved service's row, or NOT_FOUND, or CONFLICT unless it is approved. */
export async function approvedService(db: DbOrTx, name: string): Promise<typeof services.$inferSelect> {
  const [row] = ServiceName.safeParse(name).success ? await db.select().from(services).where(eq(services.name, name)) : []
  if (!row) throw notFound({ key: 'services.errors.notFound', params: { name } }, `There is no service ${name}`)
  if (row.status !== 'approved') throw conflict({ key: 'services.errors.notApproved', params: { name } }, `${name} is not approved`)
  return row
}

/**
 * Whether the instance has a host, whether it answers, and the services it holds, by name: for the Services screen.
 * Permission: `services.read`. A host that cannot be reached is a state here, not an error.
 */
export async function serviceHostState(ctx: ServiceContext): Promise<ServiceHostState> {
  assertCan(ctx.actor, 'services.read')
  if (!ctx.serviceHost) return { configured: false }
  try {
    const list = await ctx.serviceHost.list()
    return { configured: true, reachable: true, services: Object.fromEntries(list.map(service => [service.name, service])) }
  } catch (error) {
    if (!(error instanceof ServiceHostError)) throw error
    return { configured: true, reachable: false, error: error.message }
  }
}

/**
 * Registers an approved service's declaration with the host: every service an admin approved is trusted (decision 0002 point 14
 * point 6: approved for exactly that digest), so it runs in a plain container, never under gVisor.
 */
export function registerOnHost(host: ServiceHost, declaration: unknown): Promise<HostedService> {
  return host.register(declaration, true)
}

/**
 * Starts an approved service on the host, with a new token of its own on SHADE's API (step H6). One the host does not
 * know yet (approved while it could not be reached) is registered first. The answer comes at once; the pull, scan and
 * run go on, shown on the Services screen. Permission: `services.manage`.
 * - NOT_FOUND; CONFLICT unless approved, without a host, when the host refuses (already running), or when the token
 *   would not work because the admin who approved the service is no longer active (`services.errors.tokenStopped`);
 *   UNAVAILABLE when the host cannot be reached.
 * - The token: issued under the `services` lock (owned by the approving admin, with exactly the declaration's uses)
 *   and sent with the start, outside any transaction. Once the host took it, a second transaction makes it the
 *   service's and deletes the old one, audited `services.start` with its prefix. When the host refuses, the new token is
 *   deleted and the old one stays. When the service was revoked meanwhile (approved again too), the new token is
 *   deleted, the host is asked to stop it, and the answer is CONFLICT.
 */
export async function startService(ctx: ServiceContext, name: string): Promise<HostedService> {
  assertCan(ctx.actor, 'services.manage')
  await approvedService(ctx.db, name)
  const host = hostOf(ctx)
  const issued = await ctx.db.transaction(async (tx) => {
    await lockServices(tx)
    const row = await approvedService(tx, name)
    const owner = row.approvedBy ? (await teamMembersOf(tx, [row.approvedBy])).get(row.approvedBy) : undefined
    if (!row.approvedBy || !owner?.active) throw conflict({ key: 'services.errors.tokenStopped', params: { name } }, `The admin who approved ${name} is no longer active, so its token would not work: revoke it and approve it again`)
    const token = await issueServiceToken(tx, { ownerId: row.approvedBy, service: name, actions: row.declaration.capabilities.uses ?? [] })
    return { token, row }
  })
  let started: HostedService
  try {
    try {
      started = await host.start(name, issued.token.raw)
    } catch (error) {
      if (!(error instanceof ServiceHostError) || error.code !== 'NOT_FOUND') throw error
      await registerOnHost(host, issued.row.declaration)
      started = await host.start(name, issued.token.raw)
    }
  } catch (error) {
    await deleteServiceToken(ctx.db, issued.token.id)
    throw hostRefusal(error, name)
  }
  const stillApproved = await ctx.db.transaction(async (tx) => {
    await lockServices(tx)
    const [current] = await tx.select().from(services).where(eq(services.name, name))
    // The approval the token was issued from: one revoked and given again meanwhile has a token of its own, which stays.
    if (current?.status !== 'approved' || current.approvedAt?.getTime() !== issued.row.approvedAt?.getTime()) {
      await deleteServiceToken(tx, issued.token.id)
      return false
    }
    // Every other token of the service goes: the old one, and any left by a start that died before this swap.
    await deleteServiceTokensOf(tx, name, issued.token.id)
    await tx.update(services).set({ tokenId: issued.token.id, updatedAt: new Date() }).where(eq(services.name, name))
    await recordAudit(tx, ctx, {
      action: 'services.start',
      targetType: 'service',
      targetId: name,
      summary: `Started the service ${name} on the host, with a new token`,
      meta: { imageDigest: current.imageDigest, tokenPrefix: issued.token.prefix }
    })
    return true
  })
  if (!stillApproved) {
    await host.stop(name).catch(() => null)
    throw conflict({ key: 'services.errors.notApproved', params: { name } }, `${name} is not approved`)
  }
  return started
}

/**
 * Stops an approved service on the host; its container stays, so its logs can still be read. Permission:
 * `services.manage`. As `startService`'s refusals. Audit `services.stop`.
 */
export async function stopService(ctx: ServiceContext, name: string): Promise<HostedService> {
  assertCan(ctx.actor, 'services.manage')
  await approvedService(ctx.db, name)
  const host = hostOf(ctx)
  let stopped: HostedService
  try {
    stopped = await host.stop(name)
  } catch (error) {
    throw hostRefusal(error, name)
  }
  await recordAudit(ctx.db, ctx, { action: 'services.stop', targetType: 'service', targetId: name, summary: `Stopped the service ${name} on the host` })
  return stopped
}

/** A service SHADE knows, in any status (a revoked one may still be on the host): NOT_FOUND otherwise. */
async function knownService(db: DbOrTx, name: string): Promise<void> {
  const [row] = ServiceName.safeParse(name).success ? await db.select({ name: services.name }).from(services).where(eq(services.name, name)) : []
  if (!row) throw notFound({ key: 'services.errors.notFound', params: { name } }, `There is no service ${name}`)
}

/**
 * The last lines of a service's log on the host (step H6): its output and the host's own lines about it (starts,
 * failures, egress decisions, calls). Permission: `services.read`. NOT_FOUND; CONFLICT without a host or when the host
 * does not have it; UNAVAILABLE when it cannot be reached. `lines`: 1 to 1000, 200 by default.
 */
export async function serviceLogs(ctx: ServiceContext, name: string, query: unknown = {}): Promise<ServiceLogs> {
  assertCan(ctx.actor, 'services.read')
  const { lines } = parseInput(ServiceLogsQuery, query)
  await knownService(ctx.db, name)
  const host = hostOf(ctx)
  try {
    return { lines: await host.logs(name, lines) }
  } catch (error) {
    throw hostRefusal(error, name)
  }
}

/**
 * A service's use on the host, sampled every half minute (step H6): CPU, memory, processes, network and disk, from
 * `since` on (the last day by default). Permission: `services.read`. As `serviceLogs`'s refusals.
 */
export async function serviceMetrics(ctx: ServiceContext, name: string, query: unknown = {}): Promise<ServiceMetrics> {
  assertCan(ctx.actor, 'services.read')
  const { since } = parseInput(ServiceMetricsQuery, query)
  await knownService(ctx.db, name)
  const host = hostOf(ctx)
  try {
    return { samples: await host.metrics(name, since) }
  } catch (error) {
    throw hostRefusal(error, name)
  }
}

/** Whether `error` is the host's refusal of a service it does not know. */
export const notOnHost = (error: unknown) => error instanceof ServiceHostError && error.code === 'NOT_FOUND'

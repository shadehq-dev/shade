import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context'
import type { DbOrTx } from '../../../kernel/db'
import { conflict, notFound, serviceUnavailable, validation } from '../../../kernel/errors'
import { ServiceHostError, type HostedService, type ServiceHost } from '../../../kernel/ports'
import { assertCan } from '../../../kernel/permissions'
import { recordAudit } from '../../audit/server'
import { ServiceName, type ServiceHostState } from '../shared/services'
import { services } from './services.sql'

/*
 * The client's services on the host (decision 0024; shade-host plan step H5): `ctx.host`, the port the API sets when
 * `SHADE_HOST_URL` and `SHADE_HOST_TOKEN` are (its adapter, `apps/api/src/orchestrators/host.ts`). Approving a service
 * registers its declaration there and revoking takes it off (services.ts); an admin starts and stops it from the
 * Services screen (`services.manage`, audited `services.start` and `services.stop`). Without a host, services can be
 * approved, never run or called, and the screen says so.
 */

/**
 * A refusal or failure of the host as SHADE's error, by key (decision 0029): the host or the service could not be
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
  if (!ctx.host) throw conflict({ key: 'services.errors.noHost' }, 'No host is set up for services: set SHADE_HOST_URL and SHADE_HOST_TOKEN')
  return ctx.host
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
  if (!ctx.host) return { configured: false }
  try {
    const list = await ctx.host.list()
    return { configured: true, reachable: true, services: Object.fromEntries(list.map(service => [service.name, service])) }
  } catch (error) {
    if (!(error instanceof ServiceHostError)) throw error
    return { configured: true, reachable: false, error: error.message }
  }
}

/**
 * Registers an approved service's declaration with the host: every service an admin approved is trusted (decision 0024
 * point 6: approved for exactly that digest), so it runs in a plain container, never under gVisor.
 */
export function registerOnHost(host: ServiceHost, declaration: unknown): Promise<HostedService> {
  return host.register(declaration, true)
}

/**
 * Starts an approved service on the host. One the host does not know yet (approved while it could not be reached) is
 * registered first. The answer comes at once; the pull, scan and run go on, shown on the Services screen. Permission:
 * `services.manage`. NOT_FOUND; CONFLICT unless approved, without a host, or when the host refuses (already running);
 * UNAVAILABLE when it cannot be reached. Audit `services.start`.
 */
export async function startService(ctx: ServiceContext, name: string): Promise<HostedService> {
  assertCan(ctx.actor, 'services.manage')
  const row = await approvedService(ctx.db, name)
  const host = hostOf(ctx)
  let started: HostedService
  try {
    try {
      started = await host.start(name)
    } catch (error) {
      if (!(error instanceof ServiceHostError) || error.code !== 'NOT_FOUND') throw error
      await registerOnHost(host, row.declaration)
      started = await host.start(name)
    }
  } catch (error) {
    throw hostRefusal(error, name)
  }
  await recordAudit(ctx.db, ctx, { action: 'services.start', targetType: 'service', targetId: name, summary: `Started the service ${name} on the host`, meta: { imageDigest: row.imageDigest } })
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

/** Whether `error` is the host's refusal of a service it does not know. */
export const notOnHost = (error: unknown) => error instanceof ServiceHostError && error.code === 'NOT_FOUND'

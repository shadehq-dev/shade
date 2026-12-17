import { eq } from 'drizzle-orm'
import { recordAudit, recordAuditAlone } from '../../../../kernel/events/index.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { advisoryLock, type DbOrTx } from '../../../../kernel/db/index.ts'
import { conflict, notFound, parseInput, serviceUnavailable, validation } from '../../../../kernel/errors.ts'
import { ProgramHostError, type HostedProgram, type ProgramHost } from '../../../../kernel/ports.ts'
import { programHostPort } from '../../../../kernel/service-ports.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { deleteProgramToken, deleteProgramTokensOf, issueProgramToken, teamMembersOf } from '../../../../modules/team/team/server/index.ts'
import { ProgramLogsQuery, ProgramMetricsQuery, ProgramName, type ProgramHostState, type ProgramLogs, type ProgramMetrics } from '../shared/programs.ts'
import { programs } from './programs.sql.ts'
import { inTransaction } from '../../../../kernel/context.ts'
import { db } from './data.ts'

/*
 * The client's programs on the host (decision 0006 point 2; programs host plan step H5): the host port the API
 * registered with the kernel at start when `SHADE_PROGRAMS_URL` and `SHADE_PROGRAMS_TOKEN` are set (its adapter,
 * `apps/api/src/orchestrators/host.ts`; RS10f: `ctx.programHost` is gone — the port is read here, from the kernel's
 * registry, and the module SDK's `ctx.programHost` reads the same port).
 * Approving a program registers its declaration there and revoking takes it off (programs.ts); an admin starts and
 * stops it from the Programs screen (`programs.manage`, audited `programs.start` and `programs.stop`). Without a host,
 * programs can be approved, never run or called, and the screen says so.
 *
 * A program reaches SHADE with a token of its own (step H6): every start issues a new one and sends it with the start,
 * and the host gives it to the container as `SHADE_TOKEN`, beside `SHADE_API_URL`. Only its hash is kept here, so the
 * host gets it while it still exists, at the start; the old token goes once the host has the new one.
 */

/** Every change to programs takes this lock, so an approval, a start and a revocation never cross. */
export const lockPrograms = (tx: DbOrTx) => advisoryLock(tx, 'programs')

/**
 * A refusal or failure of the host as SHADE's error, by key (decision 0003 point 19): the host or the program could not be
 * reached or answered too late (UNAVAILABLE, recorded in the error log), the program is not on the host or not in a
 * state for it (CONFLICT), or the host refused the request (VALIDATION). The host's own words, English, are a value.
 */
export function hostRefusal(error: unknown, name: string): unknown {
  if (!(error instanceof ProgramHostError)) return error
  const message = error.message
  switch (error.code) {
    case 'UNREACHABLE': return serviceUnavailable({ key: 'programs.errors.hostUnreachable', params: { message } }, `The host of the programs could not be reached: ${message}`)
    case 'NOT_FOUND': return conflict({ key: 'programs.errors.notOnHost', params: { name } }, `${name} is not on the host: start it from the Programs screen`)
    case 'CONFLICT': return conflict({ key: 'programs.errors.hostRefused', params: { name, message } }, `The host refused this for ${name}: ${message}`)
    case 'VALIDATION': return validation({ key: 'programs.errors.hostRefused', params: { name, message } }, `The host refused this for ${name}: ${message}`)
    case 'TIMEOUT': return serviceUnavailable({ key: 'programs.errors.programTimeout', params: { name } }, `${name} did not answer in time`)
    case 'BAD_GATEWAY': return serviceUnavailable({ key: 'programs.errors.programFailed', params: { name, message } }, `${name} did not answer: ${message}`)
  }
}

/** The host, or CONFLICT when this instance has none (RS10f: the port the API registered with the kernel at start). */
export function hostOf(ctx: ServiceContext): ProgramHost {
  const host = programHostPort(ctx)
  if (!host) throw conflict({ key: 'programs.errors.noHost' }, 'No host is set up for programs: set SHADE_PROGRAMS_URL and SHADE_PROGRAMS_TOKEN')
  return host
}

/** An approved program's row, or NOT_FOUND, or CONFLICT unless it is approved. */
export async function approvedProgram(db: DbOrTx, name: string): Promise<typeof programs.$inferSelect> {
  const [row] = ProgramName.safeParse(name).success ? await db.select().from(programs).where(eq(programs.name, name)) : []
  if (!row) throw notFound({ key: 'programs.errors.notFound', params: { name } }, `There is no program ${name}`)
  if (row.status !== 'approved') throw conflict({ key: 'programs.errors.notApproved', params: { name } }, `${name} is not approved`)
  return row
}

/**
 * Whether the instance has a host, whether it answers, and the programs it holds, by name: for the Programs screen.
 * Permission: `programs.read`. A host that cannot be reached is a state here, not an error.
 */
export async function programHostState(ctx: ServiceContext): Promise<ProgramHostState> {
  assertCan(ctx.actor, 'programs.read')
  const host = programHostPort(ctx)
  if (!host) return { configured: false }
  try {
    const list = await host.list()
    return { configured: true, reachable: true, programs: Object.fromEntries(list.map(program => [program.name, program])) }
  } catch (error) {
    if (!(error instanceof ProgramHostError)) throw error
    return { configured: true, reachable: false, error: error.message }
  }
}

/**
 * Registers an approved program's declaration with the host: the approval keeps its own ceremony (decision 0006 point 2.4:
 * approved for exactly that digest), and every program runs in a plain container with its limits and confinement, never
 * under gVisor (decision 0019 point 7).
 */
export function registerOnHost(host: ProgramHost, declaration: unknown): Promise<HostedProgram> {
  return host.register(declaration)
}

/**
 * Starts an approved program on the host, with a new token of its own on SHADE's API (step H6). One the host does not
 * know yet (approved while it could not be reached) is registered first. The answer comes at once; the pull, scan and
 * run go on, shown on the Programs screen. Permission: `programs.manage`.
 * - NOT_FOUND; CONFLICT unless approved, without a host, when the host refuses (already running), or when the token
 *   would not work because the admin who approved the program is no longer active (`programs.errors.tokenStopped`);
 *   UNAVAILABLE when the host cannot be reached.
 * - The token: issued under the `programs` lock (owned by the approving admin, with exactly the declaration's uses)
 *   and sent with the start, outside any transaction. Once the host took it, a second transaction makes it the
 *   program's and deletes the old one, audited `programs.start` with its prefix. When the host refuses, the new token is
 *   deleted and the old one stays. When the program was revoked meanwhile (approved again too), the new token is
 *   deleted, the host is asked to stop it, and the answer is CONFLICT.
 */
export async function startProgram(ctx: ServiceContext, name: string): Promise<HostedProgram> {
  assertCan(ctx.actor, 'programs.manage')
  await approvedProgram(db(ctx), name)
  const host = hostOf(ctx)
  const issued = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await lockPrograms(tx)
    const row = await approvedProgram(tx, name)
    const owner = row.approvedBy ? (await teamMembersOf(inTx, [row.approvedBy])).get(row.approvedBy) : undefined
    if (!row.approvedBy || !owner?.active) throw conflict({ key: 'programs.errors.tokenStopped', params: { name } }, `The admin who approved ${name} is no longer active, so its token would not work: revoke it and approve it again`)
    const token = await issueProgramToken(inTx, { ownerId: row.approvedBy, program: name, actions: row.declaration.capabilities.uses ?? [] })
    return { token, row }
  })
  let started: HostedProgram
  try {
    try {
      started = await host.start(name, issued.token.raw)
    } catch (error) {
      if (!(error instanceof ProgramHostError) || error.code !== 'NOT_FOUND') throw error
      await registerOnHost(host, issued.row.declaration)
      started = await host.start(name, issued.token.raw)
    }
  } catch (error) {
    await deleteProgramToken(ctx, issued.token.id)
    throw hostRefusal(error, name)
  }
  const stillApproved = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await lockPrograms(tx)
    const [current] = await tx.select().from(programs).where(eq(programs.name, name))
    // The approval the token was issued from: one revoked and given again meanwhile has a token of its own, which stays.
    if (current?.status !== 'approved' || current.approvedAt?.getTime() !== issued.row.approvedAt?.getTime()) {
      await deleteProgramToken(inTx, issued.token.id)
      return false
    }
    // Every other token of the program goes: the old one, and any left by a start that died before this swap.
    await deleteProgramTokensOf(inTx, name, issued.token.id)
    await tx.update(programs).set({ tokenId: issued.token.id, updatedAt: new Date() }).where(eq(programs.name, name))
    await recordAudit(inTx, ctx, {
      action: 'programs.start',
      targetType: 'program',
      targetId: name,
      summary: `Started the program ${name} on the host, with a new token`,
      meta: { imageDigest: current.imageDigest, tokenPrefix: issued.token.prefix }
    })
    return true
  })
  if (!stillApproved) {
    await host.stop(name).catch(() => null)
    throw conflict({ key: 'programs.errors.notApproved', params: { name } }, `${name} is not approved`)
  }
  return started
}

/**
 * Stops an approved program on the host; its container stays, so its logs can still be read. Permission:
 * `programs.manage`. As `startProgram`'s refusals. Audit `programs.stop`.
 */
export async function stopProgram(ctx: ServiceContext, name: string): Promise<HostedProgram> {
  assertCan(ctx.actor, 'programs.manage')
  await approvedProgram(db(ctx), name)
  const host = hostOf(ctx)
  let stopped: HostedProgram
  try {
    stopped = await host.stop(name)
  } catch (error) {
    throw hostRefusal(error, name)
  }
  await recordAuditAlone(ctx, ctx, { action: 'programs.stop', targetType: 'program', targetId: name, summary: `Stopped the program ${name} on the host` })
  return stopped
}

/** A program SHADE knows, in any status (a revoked one may still be on the host): NOT_FOUND otherwise. */
async function knownProgram(db: DbOrTx, name: string): Promise<void> {
  const [row] = ProgramName.safeParse(name).success ? await db.select({ name: programs.name }).from(programs).where(eq(programs.name, name)) : []
  if (!row) throw notFound({ key: 'programs.errors.notFound', params: { name } }, `There is no program ${name}`)
}

/**
 * The last lines of a program's log on the host (step H6): its output and the host's own lines about it (starts,
 * failures, egress decisions, calls). Permission: `programs.read`. NOT_FOUND; CONFLICT without a host or when the host
 * does not have it; UNAVAILABLE when it cannot be reached. `lines`: 1 to 1000, 200 by default.
 */
export async function programLogs(ctx: ServiceContext, name: string, query: unknown = {}): Promise<ProgramLogs> {
  assertCan(ctx.actor, 'programs.read')
  const { lines } = parseInput(ProgramLogsQuery, query)
  await knownProgram(db(ctx), name)
  const host = hostOf(ctx)
  try {
    return { lines: await host.logs(name, lines) }
  } catch (error) {
    throw hostRefusal(error, name)
  }
}

/**
 * A program's use on the host, sampled every half minute (step H6): CPU, memory, processes, network and disk, from
 * `since` on (the last day by default). Permission: `programs.read`. As `programLogs`'s refusals.
 */
export async function programMetrics(ctx: ServiceContext, name: string, query: unknown = {}): Promise<ProgramMetrics> {
  assertCan(ctx.actor, 'programs.read')
  const { since } = parseInput(ProgramMetricsQuery, query)
  await knownProgram(db(ctx), name)
  const host = hostOf(ctx)
  try {
    return { samples: await host.metrics(name, since) }
  } catch (error) {
    throw hostRefusal(error, name)
  }
}

/** Whether `error` is the host's refusal of a program it does not know. */
export const notOnHost = (error: unknown) => error instanceof ProgramHostError && error.code === 'NOT_FOUND'

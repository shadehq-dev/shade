// The alert rule its approvals and revocations raise (decision 0019), registered as the API loads this part.
import './alerts.ts'
// What the services keep about people, found and erased through the host (decisions 0018, 0002 point 14; step H5).
import './kept-data.ts'
import { asc, eq } from 'drizzle-orm'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { conflict, forbidden, notFound, parseInput, ShadeError, validation } from '../../../kernel/errors.ts'
import type { ValidationIssue } from '../../../kernel/common.ts'
import { assertCan, assertSignedIn, isForbiddenToPlugins, listActions } from '../../../kernel/permissions.ts'
import { hitRateLimit } from '../../../kernel/protection/protection.ts'
import { toIso, toIsoOrNull } from '../../../kernel/service-helpers.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { apiTokenPrefixes, confirmIdentity, deleteServiceTokensOf, issueServiceToken, passkeyConfirmationOptions, secondFactorsOf, teamMembersOf, type TeamAuth } from '../../team/server/index.ts'
import { ApproveServiceInput, RegisterServiceInput, ServiceDeclaration, ServiceName, type ApprovedService, type ServiceSecondFactors, type ServiceView } from '../shared/services.ts'
import { hostRefusal, lockServices, notOnHost, registerOnHost } from './host.ts'
import { services } from './services.sql.ts'

/*
 * The client's services (decision 0002 point 14; shade-services plan step H2): an admin registers a service's declaration
 * (`service.json`), approves it after signing in again, and may revoke it. Approving gives the service a token of its
 * own (`api_tokens`, kind `service`), which acts as the service with exactly the actions its declaration uses
 * (`serviceActor`, `can`), never one a plugin may not hold (`isForbiddenToPlugins`). Revoking deletes the token. With
 * a host (`ctx.serviceHost`, step H5: host.ts), approving also registers the declaration there, to be started from the
 * Services screen, and revoking takes it off the host; every start gives the service a new token through the host
 * (step H6), so the approval shows a token only on an instance without a host.
 *
 * Admins only: `services.read` and `services.manage` are never a custom role's, a plugin's, a service's, MCP's or the
 * system's. Every change takes the `services` lock, writes in one transaction and is audited: `services.register`,
 * `services.approve`, `services.approve-failed` and `services.revoke`; approving and revoking raise the `services`
 * security alert to every admin (decision 0019).
 */

/** Signing in again to approve a service: at most five attempts per team member per quarter hour. */
export const SERVICE_APPROVAL_ATTEMPTS = { limit: 5, windowMs: 15 * 60_000 } as const

/** What an admin with neither two-factor nor a passkey is told: approving needs one of them. */
export const NEEDS_SECOND_FACTOR_FOR_SERVICE = 'Set up two-factor or a passkey on your account page before you approve a service'

/** Who is at this request, for signing in again (decision 0006): the team's Better Auth and the request's headers. */
export interface ServiceIdentity {
  auth: TeamAuth
  headers: Headers
}

/** Services as the screen shows them, A-Z, with the approver's name and the token's prefix: all, or the one named. */
async function viewsOf(db: DbOrTx, name?: string): Promise<ServiceView[]> {
  const rows = await db.select().from(services)
    .where(name === undefined ? undefined : eq(services.name, name))
    .orderBy(asc(services.name))
  const [approvers, prefixes] = await Promise.all([teamMembersOf(db, rows.map(row => row.approvedBy)), apiTokenPrefixes(db, rows.map(row => row.tokenId))])
  return rows.map(row => ({
    name: row.name,
    description: row.description,
    declaration: row.declaration,
    imageDigest: row.imageDigest,
    status: row.status,
    approvedBy: (row.approvedBy && approvers.get(row.approvedBy)?.name) || null,
    approvedAt: toIsoOrNull(row.approvedAt),
    tokenPrefix: (row.tokenId && prefixes.get(row.tokenId)) || null,
    // The token belongs to the admin who approved it: with them deactivated or removed, it no longer works.
    tokenStopped: row.status === 'approved' && (!(row.tokenId && prefixes.get(row.tokenId)) || !(row.approvedBy && approvers.get(row.approvedBy)?.active)),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt)
  }))
}

/** One service as the screen shows it, after a change. */
async function viewOf(db: DbOrTx, name: string): Promise<ServiceView> {
  const [view] = await viewsOf(db, name)
  return view!
}

/** The image's digest from a pinned image: `ghcr.io/acme/model@sha256:…` → `sha256:…`. */
const digestOf = (image: string) => image.slice(image.lastIndexOf('@') + 1)

/** Every service, A–Z by name. Permission: `services.read`. */
export async function listServices(ctx: ServiceContext): Promise<ServiceView[]> {
  assertCan(ctx.actor, 'services.read')
  return viewsOf(ctx.db)
}

/**
 * What is wrong with the actions a declaration uses: one a plugin may never hold (what stays with admins), or one SHADE
 * doesn't know. A service's token holds exactly what remains (decision 0002 point 14.5).
 */
function usesProblems(uses: readonly string[]): ValidationIssue[] {
  const known = new Set(listActions())
  return uses.flatMap((action, index): ValidationIssue[] => {
    const path = `capabilities.uses.${index}`
    if (isForbiddenToPlugins(action)) return [{ path, message: `"${action}" stays with admins: a service can never be given it`, key: 'services.errors.useForbidden', params: { action } }]
    if (!known.has(action)) return [{ path, message: `"${action}" is not an action SHADE knows`, key: 'services.errors.useUnknown', params: { action } }]
    return []
  })
}

/**
 * Registers a service's declaration (`service.json`), waiting for an admin's approval. Nothing runs and no token is
 * made. Permission: `services.manage`.
 * - VALIDATION: not a declaration (each problem as an issue), a port listed twice, or a use a service may never hold or
 *   SHADE doesn't know.
 * - CONFLICT for an approved service: revoke it first. A pending one is replaced; a revoked one waits again.
 * - Audit `services.register` with the image and its uses.
 */
export async function registerService(ctx: ServiceContext, input: unknown): Promise<ServiceView> {
  assertCan(ctx.actor, 'services.manage')
  const { declaration: raw } = parseInput(RegisterServiceInput, input)
  const parsed = ServiceDeclaration.safeParse(raw)
  if (!parsed.success) {
    throw validation({ key: 'services.errors.notDeclaration' }, 'This is not a service declaration', parsed.error.issues.map(issue => ({ path: issue.path.join('.'), message: issue.message })))
  }
  const declaration = parsed.data
  const repeated = declaration.ports.filter((port, index) => declaration.ports.indexOf(port) !== index)
  const problems: ValidationIssue[] = [
    ...repeated.map(port => ({ path: 'ports', message: `Port ${port} is listed twice`, key: 'services.errors.portTwice', params: { port } })),
    // Personal data is found and erased through a call on its port (step H5, decision 0018): such a service serves one.
    ...(declaration.capabilities.personalData && !declaration.ports.length ? [{ path: 'ports', message: 'A service that keeps personal data serves a port, where it answers find and erase', key: 'services.errors.personalDataPort' }] : []),
    ...usesProblems(declaration.capabilities.uses ?? [])
  ]
  if (problems.length) throw validation({ key: 'services.errors.notDeclaration' }, 'This is not a service declaration', problems)

  await ctx.db.transaction(async (tx) => {
    await lockServices(tx)
    const [existing] = await tx.select({ status: services.status }).from(services).where(eq(services.name, declaration.name))
    if (existing?.status === 'approved') {
      throw conflict({ key: 'services.errors.approvedAlready', params: { name: declaration.name } }, `${declaration.name} is approved: revoke it before you register a new declaration`)
    }
    const values = {
      description: declaration.description,
      declaration,
      imageDigest: digestOf(declaration.image),
      status: 'pending' as const,
      approvedBy: null,
      approvedAt: null,
      tokenId: null,
      updatedAt: new Date()
    }
    await tx.insert(services).values({ name: declaration.name, ...values })
      .onConflictDoUpdate({ target: services.name, set: values })
    await recordAudit(tx, ctx, {
      action: 'services.register',
      targetType: 'service',
      targetId: declaration.name,
      summary: existing ? `Registered a new declaration of the service ${declaration.name}` : `Registered the service ${declaration.name}`,
      meta: { image: declaration.image, uses: declaration.capabilities.uses ?? [], hosts: declaration.capabilities.network?.hosts ?? [] }
    })
  })
  return viewOf(ctx.db, declaration.name)
}

/** The admin's own second factors, for the approval dialog. Permission: `services.manage`, a signed-in team member. */
export async function serviceApprovalFactors(ctx: ServiceContext): Promise<ServiceSecondFactors> {
  assertCan(ctx.actor, 'services.manage')
  assertSignedIn(ctx.actor)
  return secondFactorsOf(ctx.db, ctx.actor.id)
}

/**
 * The options of a passkey confirmation for approving a service, with the challenge cookie: only the admin's own
 * passkeys. Permission: `services.manage`, a signed-in team member.
 */
export async function servicePasskeyOptions(ctx: ServiceContext, identity: ServiceIdentity): Promise<{ value: unknown, headers: Headers }> {
  assertCan(ctx.actor, 'services.manage')
  assertSignedIn(ctx.actor)
  return passkeyConfirmationOptions(ctx, identity.auth, identity.headers)
}

/** Audits a refused approval (`services.approve-failed`) in its own transaction: the refusal is kept. */
async function approveFailed(ctx: ServiceContext, name: string, reason: string): Promise<void> {
  await ctx.db.transaction(tx => recordAudit(tx, ctx, {
    action: 'services.approve-failed',
    targetType: 'service',
    targetId: name,
    summary: `Approving the service ${name} was refused: ${reason}`,
    meta: { reason }
  }))
}

/**
 * Approves a pending service (decision 0002 point 14.4): the admin types its name and signs in again with the password
 * and a two-factor code or a passkey, never the password alone (as approving a plugin, decision 0007 point 6).
 * Permission: `services.manage`, a signed-in team member.
 * - VALIDATION when `confirm` isn't the service's name.
 * - NOT_FOUND for no such service; CONFLICT unless it is pending.
 * - FORBIDDEN, worded `NEEDS_SECOND_FACTOR_FOR_SERVICE`, for an admin with neither two-factor nor a passkey.
 * - RATE_LIMITED after five attempts per team member in a quarter hour (the counters port).
 * - VALIDATION when the password or the second factor is wrong (never saying which), audited `services.approve-failed`.
 * - Otherwise, under the `services` lock in one transaction: a token of kind `service` made (owned by the admin, named
 *   after the service, with exactly its uses), the service approved, and the audit `services.approve` with its image,
 *   uses and token prefix, which raises the `services` alert.
 * - Then, with a host, its declaration is registered there (stopped, to be started from the Services screen). A host
 *   that cannot be reached or refuses doesn't undo the approval: the answer's `hostError` says why, and starting the
 *   service registers it. The token is not returned: every start replaces it with a new one the host gives the
 *   service (step H6), so nobody copies a token by hand.
 * - Without a host, the token is returned once and never shown again, for whoever runs the service elsewhere.
 */
export async function approveService(ctx: ServiceContext, identity: ServiceIdentity, name: string, input: ApproveServiceInput): Promise<ApprovedService> {
  assertCan(ctx.actor, 'services.manage')
  assertSignedIn(ctx.actor)
  const { confirm, password, code, passkey } = parseInput(ApproveServiceInput, input)
  if (confirm.trim() !== name) throw validation({ key: 'services.errors.typeName', params: { name } }, `Type ${name} to approve it`, [{ path: 'confirm', message: `Type ${name} to approve it`, key: 'services.errors.typeName', params: { name } }])
  const [row] = ServiceName.safeParse(name).success ? await ctx.db.select().from(services).where(eq(services.name, name)) : []
  if (!row) throw notFound({ key: 'services.errors.notFound', params: { name } }, `There is no service ${name}`)
  if (row.status !== 'pending') throw conflict({ key: 'services.errors.notPending', params: { name } }, `${name} is not waiting for approval`)
  const memberId = ctx.actor.id
  const factors = await secondFactorsOf(ctx.db, memberId)
  if (!factors.twoFactor && !factors.passkey) {
    await approveFailed(ctx, name, 'no second factor')
    throw forbidden(NEEDS_SECOND_FACTOR_FOR_SERVICE)
  }
  const attempt = await hitRateLimit(ctx.counters, `services.approve:${memberId}`, SERVICE_APPROVAL_ATTEMPTS.limit, SERVICE_APPROVAL_ATTEMPTS.windowMs)
  if (!attempt.allowed) {
    await approveFailed(ctx, name, 'too many attempts')
    throw new ShadeError('RATE_LIMITED', 'Too many attempts to sign in again. Try again in a quarter of an hour.')
  }
  const confirmed = await confirmIdentity(ctx, identity.auth, identity.headers, { password, ...(code !== undefined ? { code } : {}), ...(passkey !== undefined ? { passkey } : {}) })
  if (!confirmed) {
    await approveFailed(ctx, name, 'wrong password or second factor')
    throw validation({ key: 'common.errors.signInAgain' }, 'Sign in again: the password or the second factor is not right', [{ path: 'password', message: 'The password or the second factor is not right', key: 'common.errors.passwordOrFactor' }])
  }

  const raw = await ctx.db.transaction(async (tx) => {
    await lockServices(tx)
    const [current] = await tx.select().from(services).where(eq(services.name, name))
    if (!current) throw notFound({ key: 'services.errors.notFound', params: { name } }, `There is no service ${name}`)
    // Approved meanwhile, or a new declaration registered since it was read: approve what was reviewed, or nothing.
    if (current.status !== 'pending') throw conflict({ key: 'services.errors.notPending', params: { name } }, `${name} is not waiting for approval`)
    if (current.updatedAt.getTime() !== row.updatedAt.getTime()) throw conflict({ key: 'services.errors.changed', params: { name } }, `A new declaration of ${name} was registered meanwhile: review it again`)
    const uses = current.declaration.capabilities.uses ?? []
    const token = await issueServiceToken(tx, { ownerId: memberId, service: name, actions: uses })
    await tx.update(services)
      .set({ status: 'approved', approvedBy: teamMemberIdOf(ctx), approvedAt: new Date(), tokenId: token.id, updatedAt: new Date() })
      .where(eq(services.name, name))
    await recordAudit(tx, ctx, {
      action: 'services.approve',
      targetType: 'service',
      targetId: name,
      summary: `Approved the service ${name} (${current.imageDigest.slice(0, 19)}), with a token of its own`,
      meta: { image: current.declaration.image, imageDigest: current.imageDigest, uses, hosts: current.declaration.capabilities.network?.hosts ?? [], tokenPrefix: token.prefix, by: confirmed.by }
    })
    return token.raw
  })
  if (!ctx.serviceHost) return { service: await viewOf(ctx.db, name), token: raw }
  let hostError: string | undefined
  try {
    await registerOnHost(ctx.serviceHost, row.declaration)
  } catch (error) {
    hostError = error instanceof Error ? error.message : String(error)
  }
  return { service: await viewOf(ctx.db, name), ...(hostError !== undefined ? { hostError } : {}) }
}

/**
 * Revokes an approved service (decision 0002 point 14): its token is deleted at once, so its next call is refused; the row
 * stays, revoked, and a new declaration may be registered for it. Then, with a host, it is taken off the host (stopped,
 * its container and network removed). Permission: `services.manage`. NOT_FOUND; CONFLICT unless it is approved, or
 * revoked and still on the host (revoking again takes it off). Audit `services.revoke`, which raises the `services`
 * alert. The revocation stands when the host cannot take it off: that is UNAVAILABLE or CONFLICT in the host's words,
 * and the Services screen shows it still there.
 */
export async function revokeService(ctx: ServiceContext, name: string): Promise<ServiceView> {
  assertCan(ctx.actor, 'services.manage')
  const revoked = await ctx.db.transaction(async (tx) => {
    await lockServices(tx)
    const [current] = ServiceName.safeParse(name).success ? await tx.select().from(services).where(eq(services.name, name)) : []
    if (!current) throw notFound({ key: 'services.errors.notFound', params: { name } }, `There is no service ${name}`)
    if (current.status === 'revoked' && ctx.serviceHost) return false
    if (current.status !== 'approved') throw conflict({ key: 'services.errors.notApproved', params: { name } }, `${name} is not approved`)
    // Every token of the service, also one a start left behind when it died before taking it (review F3).
    await deleteServiceTokensOf(tx, name)
    await tx.update(services)
      .set({ status: 'revoked', tokenId: null, updatedAt: new Date() })
      .where(eq(services.name, name))
    await recordAudit(tx, ctx, {
      action: 'services.revoke',
      targetType: 'service',
      targetId: name,
      summary: `Revoked the service ${name}, and its token`,
      meta: { image: current.declaration.image, imageDigest: current.imageDigest }
    })
    return true
  })
  if (ctx.serviceHost) {
    try {
      await ctx.serviceHost.remove(name)
    } catch (error) {
      // Revoked earlier and no longer on the host: there was nothing left to do.
      if (!notOnHost(error)) throw hostRefusal(error, name)
      if (!revoked) throw conflict({ key: 'services.errors.notApproved', params: { name } }, `${name} is not approved`)
    }
  }
  return viewOf(ctx.db, name)
}

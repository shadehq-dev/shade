// The alert rule its approvals and revocations raise (decision 0018), registered as the API loads this part.
import './alerts.ts'
import { recordAudit } from '../../../../kernel/events/index.ts'
// What the programs keep about people, found and erased through the host (decisions 0017, 0006 point 2; step H5).
import './kept-data.ts'
import { asc, eq } from 'drizzle-orm'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { conflict, forbidden, notFound, parseInput, ShadeError, validation } from '../../../../kernel/errors.ts'
import type { ValidationIssue } from '../../../../kernel/common.ts'
import { assertCan, assertSignedIn, listActions, mayHold } from '../../../../kernel/permissions.ts'
import { hitRateLimit } from '../../../../kernel/protection/protection.ts'
import { toIso, toIsoOrNull } from '../../../../kernel/service-helpers.ts'
import { programHostPort } from '../../../../kernel/service-ports.ts'
import { apiTokenPrefixes, confirmIdentity, deleteProgramTokensOf, issueProgramToken, passkeyConfirmationOptions, secondFactorsOf, teamMembersOf, type TeamAuth } from '../../../../modules/team/team/server/index.ts'
import { ApproveProgramInput, RegisterProgramInput, ProgramDeclaration, ProgramName, type ApprovedProgram, type ProgramSecondFactors, type ProgramView } from '../shared/programs.ts'
import { hostRefusal, lockPrograms, notOnHost, registerOnHost } from './host.ts'
import { programs } from './programs.sql.ts'
import { inTransaction } from '../../../../kernel/context.ts'
import { db } from './data.ts'

/*
 * The client's programs (decision 0006 point 2; programs host plan step H2): an admin registers a program's declaration
 * (`program.json`), approves it after signing in again, and may revoke it. Approving gives the program a token of its
 * own (`api_tokens`, kind `program`), which acts as the program with exactly the actions its declaration uses
 * (`programActor`, `can`), never one a module may not hold (`mayHold('program', …)`). Revoking deletes the token. With
 * a host (the host port the API registered with the kernel, step H5: host.ts), approving also registers the declaration there, to be started from the
 * Programs screen, and revoking takes it off the host; every start gives the program a new token through the host
 * (step H6), so the approval shows a token only on an instance without a host.
 *
 * Admins only: `programs.read` and `programs.manage` are never a custom role's, a module's, a program's, MCP's or the
 * system's. Every change takes the `programs` lock, writes in one transaction and is audited: `programs.register`,
 * `programs.approve`, `programs.approve-failed` and `programs.revoke`; approving and revoking raise the `programs`
 * security alert to every admin (decision 0018).
 */

/** Signing in again to approve a program: at most five attempts per team member per quarter hour. */
export const PROGRAM_APPROVAL_ATTEMPTS = { limit: 5, windowMs: 15 * 60_000 } as const

/** What an admin with neither two-factor nor a passkey is told: approving needs one of them. */
export const NEEDS_SECOND_FACTOR_FOR_PROGRAM = 'Set up two-factor or a passkey on your account page before you approve a program'

/** Who is at this request, for signing in again (decision 0010): the team's Better Auth and the request's headers. */
export interface ProgramIdentity {
  auth: TeamAuth
  headers: Headers
}

/** Programs as the screen shows them, A-Z, with the approver's name and the token's prefix: all, or the one named. */
async function viewsOf(db: DbOrTx, name?: string): Promise<ProgramView[]> {
  const rows = await db.select().from(programs)
    .where(name === undefined ? undefined : eq(programs.name, name))
    .orderBy(asc(programs.name))
  const [approvers, prefixes] = await Promise.all([teamMembersOf({ db }, rows.map(row => row.approvedBy)), apiTokenPrefixes({ db }, rows.map(row => row.tokenId))])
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

/** One program as the screen shows it, after a change. */
async function viewOf(db: DbOrTx, name: string): Promise<ProgramView> {
  const [view] = await viewsOf(db, name)
  return view!
}

/** The image's digest from a pinned image: `ghcr.io/acme/model@sha256:…` → `sha256:…`. */
const digestOf = (image: string) => image.slice(image.lastIndexOf('@') + 1)

/** Every program, A–Z by name. Permission: `programs.read`. */
export async function listPrograms(ctx: ServiceContext): Promise<ProgramView[]> {
  assertCan(ctx.actor, 'programs.read')
  return viewsOf(db(ctx))
}

/**
 * What is wrong with the actions a declaration uses: one a module may never hold (what stays with admins), or one SHADE
 * doesn't know. A program's token holds exactly what remains (decision 0006 point 2.5).
 */
function usesProblems(uses: readonly string[]): ValidationIssue[] {
  const known = new Set(listActions())
  return uses.flatMap((action, index): ValidationIssue[] => {
    const path = `capabilities.uses.${index}`
    if (!mayHold('program', action)) return [{ path, message: `"${action}" stays with admins: a program can never be given it`, key: 'programs.errors.useForbidden', params: { action } }]
    if (!known.has(action)) return [{ path, message: `"${action}" is not an action SHADE knows`, key: 'programs.errors.useUnknown', params: { action } }]
    return []
  })
}

/**
 * Registers a program's declaration (`program.json`), waiting for an admin's approval. Nothing runs and no token is
 * made. Permission: `programs.manage`.
 * - VALIDATION: not a declaration (each problem as an issue), a port listed twice, or a use a program may never hold or
 *   SHADE doesn't know.
 * - CONFLICT for an approved program: revoke it first. A pending one is replaced; a revoked one waits again.
 * - Audit `programs.register` with the image and its uses.
 */
export async function registerProgram(ctx: ServiceContext, input: unknown): Promise<ProgramView> {
  assertCan(ctx.actor, 'programs.manage')
  const { declaration: raw } = parseInput(RegisterProgramInput, input)
  const parsed = ProgramDeclaration.safeParse(raw)
  if (!parsed.success) {
    throw validation({ key: 'programs.errors.notDeclaration' }, 'This is not a program declaration', parsed.error.issues.map(issue => ({ path: issue.path.join('.'), message: issue.message })))
  }
  const declaration = parsed.data
  const repeated = declaration.ports.filter((port, index) => declaration.ports.indexOf(port) !== index)
  const problems: ValidationIssue[] = [
    ...repeated.map(port => ({ path: 'ports', message: `Port ${port} is listed twice`, key: 'programs.errors.portTwice', params: { port } })),
    // Personal data is found and erased through a call on its port (step H5, decision 0017): such a program serves one.
    ...(declaration.capabilities.personalData && !declaration.ports.length ? [{ path: 'ports', message: 'A program that keeps personal data serves a port, where it answers find and erase', key: 'programs.errors.personalDataPort' }] : []),
    ...usesProblems(declaration.capabilities.uses ?? [])
  ]
  if (problems.length) throw validation({ key: 'programs.errors.notDeclaration' }, 'This is not a program declaration', problems)

  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await lockPrograms(tx)
    const [existing] = await tx.select({ status: programs.status }).from(programs).where(eq(programs.name, declaration.name))
    if (existing?.status === 'approved') {
      throw conflict({ key: 'programs.errors.approvedAlready', params: { name: declaration.name } }, `${declaration.name} is approved: revoke it before you register a new declaration`)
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
    await tx.insert(programs).values({ name: declaration.name, ...values })
      .onConflictDoUpdate({ target: programs.name, set: values })
    await recordAudit(inTx, ctx, {
      action: 'programs.register',
      targetType: 'program',
      targetId: declaration.name,
      summary: existing ? `Registered a new declaration of the program ${declaration.name}` : `Registered the program ${declaration.name}`,
      meta: { image: declaration.image, uses: declaration.capabilities.uses ?? [], hosts: declaration.capabilities.network?.hosts ?? [] }
    })
  })
  return viewOf(db(ctx), declaration.name)
}

/** The admin's own second factors, for the approval dialog. Permission: `programs.manage`, a signed-in team member. */
export async function programApprovalFactors(ctx: ServiceContext): Promise<ProgramSecondFactors> {
  assertCan(ctx.actor, 'programs.manage')
  assertSignedIn(ctx.actor)
  return secondFactorsOf(ctx, ctx.actor.id)
}

/**
 * The options of a passkey confirmation for approving a program, with the challenge cookie: only the admin's own
 * passkeys. Permission: `programs.manage`, a signed-in team member.
 */
export async function programPasskeyOptions(ctx: ServiceContext, identity: ProgramIdentity): Promise<{ value: unknown, headers: Headers }> {
  assertCan(ctx.actor, 'programs.manage')
  assertSignedIn(ctx.actor)
  return passkeyConfirmationOptions(ctx, identity.auth, identity.headers)
}

/** Audits a refused approval (`programs.approve-failed`) in its own transaction: the refusal is kept. */
async function approveFailed(ctx: ServiceContext, name: string, reason: string): Promise<void> {
  await inTransaction(ctx, inTx => recordAudit(inTx, ctx, {
    action: 'programs.approve-failed',
    targetType: 'program',
    targetId: name,
    summary: `Approving the program ${name} was refused: ${reason}`,
    meta: { reason }
  }))
}

/**
 * Approves a pending program (decision 0006 point 2.4): the admin types its name and signs in again with the password
 * and a two-factor code or a passkey, never the password alone (its own ceremony, not borrowed from 0011 point 6).
 * Permission: `programs.manage`, a signed-in team member.
 * - VALIDATION when `confirm` isn't the program's name.
 * - NOT_FOUND for no such program; CONFLICT unless it is pending.
 * - FORBIDDEN, worded `NEEDS_SECOND_FACTOR_FOR_PROGRAM`, for an admin with neither two-factor nor a passkey.
 * - RATE_LIMITED after five attempts per team member in a quarter hour (the counters port).
 * - VALIDATION when the password or the second factor is wrong (never saying which), audited `programs.approve-failed`.
 * - Otherwise, under the `programs` lock in one transaction: a token of kind `program` made (owned by the admin, named
 *   after the program, with exactly its uses), the program approved, and the audit `programs.approve` with its image,
 *   uses and token prefix, which raises the `programs` alert.
 * - Then, with a host, its declaration is registered there (stopped, to be started from the Programs screen). A host
 *   that cannot be reached or refuses doesn't undo the approval: the answer's `hostError` says why, and starting the
 *   program registers it. The token is not returned: every start replaces it with a new one the host gives the
 *   program (step H6), so nobody copies a token by hand.
 * - Without a host, the token is returned once and never shown again, for whoever runs the program elsewhere.
 */
export async function approveProgram(ctx: ServiceContext, identity: ProgramIdentity, name: string, input: ApproveProgramInput): Promise<ApprovedProgram> {
  assertCan(ctx.actor, 'programs.manage')
  assertSignedIn(ctx.actor)
  const { confirm, password, code, passkey } = parseInput(ApproveProgramInput, input)
  if (confirm.trim() !== name) throw validation({ key: 'programs.errors.typeName', params: { name } }, `Type ${name} to approve it`, [{ path: 'confirm', message: `Type ${name} to approve it`, key: 'programs.errors.typeName', params: { name } }])
  const [row] = ProgramName.safeParse(name).success ? await db(ctx).select().from(programs).where(eq(programs.name, name)) : []
  if (!row) throw notFound({ key: 'programs.errors.notFound', params: { name } }, `There is no program ${name}`)
  if (row.status !== 'pending') throw conflict({ key: 'programs.errors.notPending', params: { name } }, `${name} is not waiting for approval`)
  const memberId = ctx.actor.id
  const factors = await secondFactorsOf(ctx, memberId)
  if (!factors.twoFactor && !factors.passkey) {
    await approveFailed(ctx, name, 'no second factor')
    throw forbidden(NEEDS_SECOND_FACTOR_FOR_PROGRAM)
  }
  const attempt = await hitRateLimit(ctx.counters, `programs.approve:${memberId}`, PROGRAM_APPROVAL_ATTEMPTS.limit, PROGRAM_APPROVAL_ATTEMPTS.windowMs)
  if (!attempt.allowed) {
    await approveFailed(ctx, name, 'too many attempts')
    throw new ShadeError('RATE_LIMITED', 'Too many attempts to sign in again. Try again in a quarter of an hour.')
  }
  const confirmed = await confirmIdentity(ctx, identity.auth, identity.headers, { password, ...(code !== undefined ? { code } : {}), ...(passkey !== undefined ? { passkey } : {}) })
  if (!confirmed) {
    await approveFailed(ctx, name, 'wrong password or second factor')
    throw validation({ key: 'common.errors.signInAgain' }, 'Sign in again: the password or the second factor is not right', [{ path: 'password', message: 'The password or the second factor is not right', key: 'common.errors.passwordOrFactor' }])
  }

  const raw = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await lockPrograms(tx)
    const [current] = await tx.select().from(programs).where(eq(programs.name, name))
    if (!current) throw notFound({ key: 'programs.errors.notFound', params: { name } }, `There is no program ${name}`)
    // Approved meanwhile, or a new declaration registered since it was read: approve what was reviewed, or nothing.
    if (current.status !== 'pending') throw conflict({ key: 'programs.errors.notPending', params: { name } }, `${name} is not waiting for approval`)
    if (current.updatedAt.getTime() !== row.updatedAt.getTime()) throw conflict({ key: 'programs.errors.changed', params: { name } }, `A new declaration of ${name} was registered meanwhile: review it again`)
    const uses = current.declaration.capabilities.uses ?? []
    const token = await issueProgramToken(inTx, { ownerId: memberId, program: name, actions: uses })
    await tx.update(programs)
      .set({ status: 'approved', approvedBy: teamMemberIdOf(ctx), approvedAt: new Date(), tokenId: token.id, updatedAt: new Date() })
      .where(eq(programs.name, name))
    await recordAudit(inTx, ctx, {
      action: 'programs.approve',
      targetType: 'program',
      targetId: name,
      summary: `Approved the program ${name} (${current.imageDigest.slice(0, 19)}), with a token of its own`,
      meta: { image: current.declaration.image, imageDigest: current.imageDigest, uses, hosts: current.declaration.capabilities.network?.hosts ?? [], tokenPrefix: token.prefix, by: confirmed.by }
    })
    return token.raw
  })
  const host = programHostPort(ctx)
  if (!host) return { program: await viewOf(db(ctx), name), token: raw }
  let hostError: string | undefined
  try {
    await registerOnHost(host, row.declaration)
  } catch (error) {
    hostError = error instanceof Error ? error.message : String(error)
  }
  return { program: await viewOf(db(ctx), name), ...(hostError !== undefined ? { hostError } : {}) }
}

/**
 * Revokes an approved program (decision 0006 point 2): its token is deleted at once, so its next call is refused; the row
 * stays, revoked, and a new declaration may be registered for it. Then, with a host, it is taken off the host (stopped,
 * its container and network removed). Permission: `programs.manage`. NOT_FOUND; CONFLICT unless it is approved, or
 * revoked and still on the host (revoking again takes it off). Audit `programs.revoke`, which raises the `programs`
 * alert. The revocation stands when the host cannot take it off: that is UNAVAILABLE or CONFLICT in the host's words,
 * and the Programs screen shows it still there.
 */
export async function revokeProgram(ctx: ServiceContext, name: string): Promise<ProgramView> {
  assertCan(ctx.actor, 'programs.manage')
  const revoked = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await lockPrograms(tx)
    const [current] = ProgramName.safeParse(name).success ? await tx.select().from(programs).where(eq(programs.name, name)) : []
    if (!current) throw notFound({ key: 'programs.errors.notFound', params: { name } }, `There is no program ${name}`)
    if (current.status === 'revoked' && programHostPort(ctx)) return false // revoked and still on the host: take it off below
    if (current.status !== 'approved') throw conflict({ key: 'programs.errors.notApproved', params: { name } }, `${name} is not approved`)
    // Every token of the program, also one a start left behind when it died before taking it (review F3).
    await deleteProgramTokensOf(inTx, name)
    await tx.update(programs)
      .set({ status: 'revoked', tokenId: null, updatedAt: new Date() })
      .where(eq(programs.name, name))
    await recordAudit(inTx, ctx, {
      action: 'programs.revoke',
      targetType: 'program',
      targetId: name,
      summary: `Revoked the program ${name}, and its token`,
      meta: { image: current.declaration.image, imageDigest: current.imageDigest }
    })
    return true
  })
  const host = programHostPort(ctx)
  if (host) {
    try {
      await host.remove(name)
    } catch (error) {
      // Revoked earlier and no longer on the host: there was nothing left to do.
      if (!notOnHost(error)) throw hostRefusal(error, name)
      if (!revoked) throw conflict({ key: 'programs.errors.notApproved', params: { name } }, `${name} is not approved`)
    }
  }
  return viewOf(db(ctx), name)
}

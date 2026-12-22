import { advisoryLock } from '../../../../kernel/db/index.ts'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import { createHash, randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { announce } from '../../../../kernel/coordination/follow.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { conflict, forbidden, INVALID_INPUT, notFound, parseInput, serviceUnavailable, ShadeError, validation } from '../../../../kernel/errors.ts'
import { assertCan, assertSignedIn } from '../../../../kernel/permissions.ts'
import { packageHash } from '../../../../kernel/modules/signing.ts'
import { hitRateLimit } from '../../../../kernel/protection/protection.ts'
import { confirmIdentity, currentSessionId, passkeyConfirmationOptions, secondFactorsOf, teamMemberNames, type ConfirmedBy, type ConfirmIdentityInput, type TeamAuth } from '../../../team/team/server/index.ts'
import { ModulePackageFile } from '../shared/packages.ts'
import { ApproveModuleInput, ReauthenticateForApprovalInput, type AdvisoryList, type ApprovalChecks, type PendingApproval, type SecondFactors } from '../shared/trust.ts'
import { SHIPPED_ADVISORIES } from './advisories.ts'
import { approvalChecks } from './approval-checks.ts'
import { contentsByHash, resolvePackage, storeFiles } from './file-store.ts'
import { moduleApprovals, modulePackagePending } from './approvals.sql.ts'
import { assertNoUntrustedNamed, checkConsent, packageProblems, storePackage, summaryOf, type ModulePackageSummary } from './packages.ts'
import { modulePackages } from './packages.sql.ts'
import { refreshInstalledModuleSwitch } from './modules.ts'
import { modules as modulesTable } from './modules.sql.ts'
import { signatureOf } from './signatures.ts'
import { withDb, inTransaction } from '../../../../kernel/context.ts'
import { db } from './data.ts'

/*
 * The approval flow (decision 0011 point 6; module platform design §2.3): a server package no trusted key signed
 * becomes trusted when an admin approves exactly its hash, after signing in again with the password and two-factor or a
 * passkey. It exists only while the operator switched it on (`SHADE_PACKAGE_APPROVAL`, read by the API's config.ts and
 * passed here); otherwise every call is NOT_FOUND, whoever asks.
 *
 * Every step needs `packages.manage` and a signed-in team member (`modules.*` is never grantable to a module, so neither a
 * module's own actor nor a bridge call reaches them), takes a lock, writes in one transaction and is audited:
 * `packages.approval-requested`, `packages.approve-reauthenticated`, `packages.approve-failed`, `packages.approve`,
 * `packages.approval-discarded` and `packages.revoke`. `packages.approve` and `packages.revoke` raise the `modules` security
 * alert to every admin (decision 0018, `modules/errors/errors`).
 *
 * Sandbox packages (format 1) are never approved: they stay untrusted (decision 0011 point 7).
 */

/** Whether the operator switched approvals on; the API passes `config.moduleApprovals`. */
export interface ApprovalSetting {
  approvalsOn: boolean
}

/**
 * Who is at this request, for signing in again (decision 0010): the session it came with, the team member's second
 * factors, and the check of the password with one of them. `teamIdentity` makes it from Better Auth; nothing else does.
 */
export interface ApprovalIdentity {
  /** The session's id; UNAUTHORIZED without the team member's session. */
  sessionId(): Promise<string>
  factors(): Promise<SecondFactors>
  /** The session's id and how the second factor was given when the password and it are right; null otherwise. */
  confirm(input: ConfirmIdentityInput): Promise<{ sessionId: string, by: ConfirmedBy } | null>
  /** The options of a passkey confirmation, and the challenge cookie to send with them. */
  passkeyOptions(): Promise<{ value: unknown, headers: Headers }>
}

/** The identity of the request with these `headers`, checked with the team's Better Auth (`confirmIdentity`). */
export function teamIdentity(auth: TeamAuth, ctx: ServiceContext, headers: Headers): ApprovalIdentity {
  return {
    sessionId: () => currentSessionId(ctx, auth, headers),
    factors: () => {
      assertSignedIn(ctx.actor)
      return secondFactorsOf(ctx, ctx.actor.id)
    },
    confirm: input => confirmIdentity(ctx, auth, headers, input),
    passkeyOptions: () => passkeyConfirmationOptions(ctx, auth, headers)
  }
}

/** How long a ticket from signing in again lasts: five minutes, single use. */
export const APPROVAL_TICKET_TTL_MS = 5 * 60_000
/** Signing in again for an approval: at most five attempts per team member per quarter hour. */
export const APPROVAL_ATTEMPTS = { limit: 5, windowMs: 15 * 60_000 } as const

/** What an admin with neither two-factor nor a passkey is told: approving needs one of them. */
export const NEEDS_SECOND_FACTOR = 'Set up two-factor or a passkey on your account page before you approve a module'

/** What a ticket is bound to: the team member, the session and the package (by name and hash). */
interface Ticket {
  memberId: string
  sessionId: string
  name: string
  hash: string
}

/** The cache key of a ticket: its SHA-256, never the ticket itself. */
const ticketKey = (ticket: string) => `plugins:approval-ticket:${createHash('sha256').update(ticket).digest('hex')}`

/** NOT_FOUND unless the operator switched approvals on, then `packages.manage` and a signed-in team member. */
function assertApprovals(ctx: ServiceContext, setting: ApprovalSetting): asserts ctx is ServiceContext & { actor: NonNullable<ServiceContext['actor']> } {
  if (!setting.approvalsOn) throw notFound()
  assertCan(ctx.actor, 'packages.manage')
  assertSignedIn(ctx.actor)
}

/** One change to the server packages at a time. */
const lockPackages = (tx: DbOrTx) => advisoryLock(tx, 'module-packages')

/** A resolved package's files as path → UTF-8 text, for the approval checks that read source. */
function textFilesOf(files: Record<string, Buffer>): Record<string, string> {
  return Object.fromEntries(Object.entries(files).map(([path, content]) => [path, content.toString('utf8')]))
}

/** A pending row's package, checked again as at upload (a stored row is never trusted to still be one). */
function pendingPackage(row: typeof modulePackagePending.$inferSelect, moduleMjs?: string): ModulePackageFile {
  const checked = packageProblems(row.package, { moduleMjs })
  if ('error' in checked) throw checked.error
  return checked.pkg
}

/**
 * Stores an uploaded server package no trusted key signed as waiting for approval (decision 0011 point 6, design §2.3
 * step 1). One pending version per name: a new upload replaces it. Nothing runs, and what is installed is unchanged:
 * the approved version keeps running until a new one is approved.
 * - The same checks as installing, besides the signature: VALIDATION for something that isn't a server package (a
 *   sandbox package is always untrusted and is never approved), a package claiming trust itself, made for another SHADE,
 *   importing modules SHADE doesn't share, or the name of an installed untrusted module.
 * - VALIDATION for a package a trusted key signed: it is installed, not approved.
 * - Audit `packages.approval-requested` with the version and hash.
 */
export async function submitForApproval(ctx: ServiceContext, setting: ApprovalSetting, file: unknown, fileContents: ReadonlyMap<string, Buffer>): Promise<PendingApproval> {
  assertApprovals(ctx, setting)
  if (file && typeof file === 'object' && (file as { format?: unknown }).format === 1) {
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'format', message: 'A sandbox package always runs untrusted: install it under Untrusted modules. Only server packages are approved', key: 'packages.errors.sandboxNotApproved' }])
  }
  const moduleMjs = fileContents.get('module.mjs')?.toString('utf8')
  const checked = packageProblems(file, { moduleMjs })
  if ('error' in checked) throw checked.error
  const { pkg } = checked
  const whole = file as Record<string, unknown>
  let signature: ReturnType<typeof signatureOf> | null = null
  try {
    signature = signatureOf(whole, ctx.trustedModuleKeys ?? [])
  } catch (error) {
    // A signature that doesn't check out is no signature: the package is approved as it is, or not at all.
    if (!(error instanceof ShadeError)) throw error
  }
  if (signature?.status === 'trusted') {
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'signature', message: `This package is signed with "${signature.key}", a key this instance trusts: install it under Server packages, no approval needed` }])
  }
  const hash = packageHash(whole)
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await lockPackages(tx)
    await assertNoUntrustedNamed(tx, pkg.name)
    // Store the file bytes in module_package_files, keyed by content hash; the pending row holds the manifest.
    await storeFiles(tx, contentsByHash(pkg, fileContents))
    const values = { version: pkg.version, package: whole, hash, uploadedBy: teamMemberIdOf(ctx), uploadedAt: new Date() }
    const [stored] = await tx.insert(modulePackagePending).values({ name: pkg.name, ...values })
      .onConflictDoUpdate({ target: modulePackagePending.name, set: values }).returning()
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'packages.approval-requested',
      targetType: 'package',
      targetId: pkg.name,
      summary: `Uploaded the ${pkg.name} package ${pkg.version} for approval`,
      meta: { version: pkg.version, hash }
    })
    return stored!
  })
  const resolved = await resolvePackage(db(ctx), pkg)
  return pendingView(db(ctx), row, approvalChecks(row.package, SHIPPED_ADVISORIES, textFilesOf(resolved.files)))
}

async function pendingView(db: DbOrTx, row: typeof modulePackagePending.$inferSelect, checks: ApprovalChecks): Promise<PendingApproval> {
  const uploader = (await teamMemberNames({ db }, [row.uploadedBy])).get(row.uploadedBy as string)
  return {
    name: row.name,
    version: row.version,
    description: typeof row.package.description === 'string' ? row.package.description : '',
    hash: row.hash,
    uploadedBy: uploader ?? null,
    uploadedAt: row.uploadedAt.toISOString(),
    findings: checks.findings.length
  }
}

/** The packages waiting for approval, by name, each with its checks (design §2.3 step 2). */
export async function listPendingApprovals(ctx: ServiceContext, setting: ApprovalSetting): Promise<(PendingApproval & { checks: ApprovalChecks })[]> {
  assertApprovals(ctx, setting)
  const rows = await db(ctx).select().from(modulePackagePending).orderBy(modulePackagePending.name)
  return Promise.all(rows.map(async (row) => {
    const pkg = ModulePackageFile.parse(row.package)
    const resolved = await resolvePackage(db(ctx), pkg)
    const checks = approvalChecks(row.package, SHIPPED_ADVISORIES, textFilesOf(resolved.files))
    return { ...await pendingView(db(ctx), row, checks), checks }
  }))
}

/** What the approval screen shows for one pending package. */
export interface ApprovalReview {
  pending: PendingApproval
  checks: ApprovalChecks
  /** The advisory list's date ("as of"). */
  advisoriesAsOf: string
  /** What approving would install, as the install consent shows it; null when it can't be installed now (`problems`). */
  summary: ModulePackageSummary | null
  /** Why it can't be approved now (what it builds on, an untrusted module of its name), in English. */
  problems: string[]
  /** The admin's own second factors: with neither, the screen says to set one up before it asks anything. */
  factors: SecondFactors
}

/**
 * One pending package for the approval screen (design §2.3 steps 2 and 3): its checks, the consent generated from its
 * declaration, and whether this admin can sign in again with a second factor. NOT_FOUND for no pending package.
 */
export async function approvalReview(ctx: ServiceContext, setting: ApprovalSetting, identity: ApprovalIdentity, name: string, advisories: AdvisoryList = SHIPPED_ADVISORIES): Promise<ApprovalReview> {
  assertApprovals(ctx, setting)
  const [row] = await db(ctx).select().from(modulePackagePending).where(eq(modulePackagePending.name, name))
  if (!row) throw notFound({ key: 'packages.errors.notWaiting' }, 'Nothing of that name is waiting for approval')
  const pendingPkg = ModulePackageFile.parse(row.package)
  const resolved = await resolvePackage(db(ctx), pendingPkg)
  const checks = approvalChecks(row.package, advisories, textFilesOf(resolved.files))
  let summary: ModulePackageSummary | null = null
  const problems: string[] = []
  try {
    summary = await summaryOf(db(ctx), pendingPackage(row, resolved.files['module.mjs']?.toString('utf8')), null)
  } catch (error) {
    if (!(error instanceof ShadeError)) throw error
    problems.push(...(error.issues?.length ? error.issues.map(issue => issue.message) : [error.message]))
  }
  return { pending: await pendingView(db(ctx), row, checks), checks, advisoriesAsOf: advisories.asOf, summary, problems, factors: await identity.factors() }
}

/** Audits a refused step of approving (`packages.approve-failed`), in its own transaction: the refusal is kept. */
async function approveFailed(ctx: ServiceContext, name: string, reason: string, meta: Record<string, unknown> = {}): Promise<void> {
  await inTransaction(ctx, (inTx) => {
    const tx = db(inTx)
    return recordAudit(withDb(ctx, tx), ctx, {
      action: 'packages.approve-failed',
      targetType: 'package',
      targetId: name,
      summary: `Approving the ${name} package was refused: ${reason}`,
      meta: { reason, ...meta }
    })
  })
}

/**
 * The options of a passkey confirmation for signing in again (design §2.3 step 4), with the challenge cookie: only the
 * admin's own passkeys. NOT_FOUND while approvals are off.
 */
export async function approvalPasskeyOptions(ctx: ServiceContext, setting: ApprovalSetting, identity: ApprovalIdentity): Promise<{ value: unknown, headers: Headers }> {
  assertApprovals(ctx, setting)
  return identity.passkeyOptions()
}

/**
 * Signs the admin in again for one approval (decision 0011 point 6, as amended 21 October 2026; design §2.3 step 4):
 * the password plus a TOTP or backup code, or the password plus a passkey, never the password alone.
 * - FORBIDDEN, worded `NEEDS_SECOND_FACTOR`, for an admin with neither two-factor nor a passkey: nothing is asked.
 * - NOT_FOUND unless that package (name and hash) is waiting for approval.
 * - RATE_LIMITED after five attempts per team member in a quarter hour, counted on the counters port (Redis);
 *   UNAVAILABLE while they cannot be counted, never an uncounted attempt.
 * - VALIDATION when the password or the second factor is wrong (never saying which), audited `packages.approve-failed`.
 * - Otherwise a ticket: 32 random bytes, kept in the cache port only as its SHA-256 for five minutes, single use, bound
 *   to the team member, this session and the package's hash. Audited `packages.approve-reauthenticated`.
 */
export async function reauthenticateForApproval(ctx: ServiceContext, setting: ApprovalSetting, identity: ApprovalIdentity, input: ReauthenticateForApprovalInput): Promise<{ ticket: string, expiresAt: string }> {
  assertApprovals(ctx, setting)
  const { name, hash, password, code, passkey } = parseInput(ReauthenticateForApprovalInput, input)
  const memberId = ctx.actor.id
  if (!ctx.cache) throw serviceUnavailable({ key: 'packages.errors.needsCache' }, 'Signing in again needs the cache (Redis)')
  const factors = await identity.factors()
  if (!factors.twoFactor && !factors.passkey) {
    await approveFailed(ctx, name, 'no second factor', { hash })
    throw forbidden(NEEDS_SECOND_FACTOR)
  }
  const [row] = await db(ctx).select({ hash: modulePackagePending.hash }).from(modulePackagePending).where(eq(modulePackagePending.name, name))
  if (row?.hash !== hash) throw notFound({ key: 'packages.errors.packageNotWaiting' }, 'That package is not waiting for approval: it was approved, discarded or replaced by a newer upload')
  const attempt = await hitRateLimit(ctx.counters, `packages.approve:${memberId}`, APPROVAL_ATTEMPTS.limit, APPROVAL_ATTEMPTS.windowMs)
  if (!attempt.allowed) {
    await approveFailed(ctx, name, 'too many attempts', { hash })
    throw new ShadeError('RATE_LIMITED', 'Too many attempts to sign in again. Try again in a quarter of an hour.')
  }
  const confirmed = await identity.confirm({ password, ...(code !== undefined ? { code } : {}), ...(passkey !== undefined ? { passkey } : {}) })
  if (!confirmed) {
    await approveFailed(ctx, name, 'wrong password or second factor', { hash, method: passkey ? 'passkey' : 'code' })
    throw validation({ key: 'common.errors.signInAgain' }, 'Sign in again: the password or the second factor is not right', [{ path: 'password', message: 'The password or the second factor is not right', key: 'common.errors.passwordOrFactor' }])
  }
  const ticket = randomBytes(32).toString('base64url')
  const bound: Ticket = { memberId, sessionId: confirmed.sessionId, name, hash }
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // One confirmation at a time per team member.
    await advisoryLock(tx, `plugin-approval:${memberId}`)
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'packages.approve-reauthenticated',
      targetType: 'package',
      targetId: name,
      summary: `Signed in again to approve the ${name} package`,
      meta: { hash, by: confirmed.by }
    })
  })
  await ctx.cache.set(ticketKey(ticket), bound, APPROVAL_TICKET_TTL_MS)
  return { ticket, expiresAt: new Date(Date.now() + APPROVAL_TICKET_TTL_MS).toISOString() }
}

/**
 * Approves a pending package (design §2.3 step 5): it becomes the installed package, trusted for exactly its hash, and
 * runs after the next restart (step 7).
 * - VALIDATION: `confirm` isn't the module's name, a check finding isn't acknowledged, or the consent misses what it
 *   asks (every capability that asks again, the new uses), or what it builds on doesn't hold.
 * - FORBIDDEN, audited `packages.approve-failed`, unless the ticket is one from signing in again in the last five
 *   minutes, unused, for this team member, this session and this package's hash. Taking it uses it up; the checks
 *   above (and the consent's) run before it is taken, so a VALIDATION leaves it for the corrected call.
 * - NOT_FOUND unless that package is waiting; CONFLICT when a newer upload replaced it meanwhile.
 * - Under the `shade:module-packages` lock, in one transaction: the approval recorded (hash, checks, approver, time),
 *   the package installed (no signature, its approval), the pending row deleted, the capabilities' states recorded, and
 *   the audit `packages.approve` with the hash, version, findings and capabilities, which raises the `modules` alert.
 */
export async function approveModulePackage(ctx: ServiceContext, setting: ApprovalSetting, identity: ApprovalIdentity, name: string, input: ApproveModuleInput): Promise<{ approvalId: string }> {
  assertApprovals(ctx, setting)
  const { hash, ticket, confirm, accepted, acknowledged } = parseInput(ApproveModuleInput, input)
  if (confirm.trim() !== name) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'confirm', message: `Type ${name} to approve it` }])
  const [waiting] = await db(ctx).select().from(modulePackagePending).where(eq(modulePackagePending.name, name))
  if (!waiting) throw notFound({ key: 'packages.errors.notWaiting' }, 'Nothing of that name is waiting for approval')
  if (waiting.hash !== hash) throw conflict({ key: 'packages.errors.uploadReplaced' }, 'A newer upload of this package replaced the one you reviewed: review it again')
  const waitingPkg = ModulePackageFile.parse(waiting.package)
  const waitingResolved = await resolvePackage(db(ctx), waitingPkg)
  const waitingModuleMjs = waitingResolved.files['module.mjs']?.toString('utf8') ?? ''
  const checks = approvalChecks(waiting.package, SHIPPED_ADVISORIES, textFilesOf(waitingResolved.files))
  const unread = checks.findings.filter(finding => !acknowledged.includes(finding.id))
  if (unread.length) throw validation({ key: 'packages.errors.acknowledgeFindings' }, 'Acknowledge every finding of the checks', unread.map(finding => ({ path: 'acknowledged', message: `Not acknowledged: ${finding.id}` })))
  // The consent and what it builds on, before the ticket is taken (read only; checked again under the lock): a consent
  // item left unticked doesn't cost the admin a sign-in again.
  await checkConsent(db(ctx), pendingPackage(waiting, waitingModuleMjs), null, accepted)

  const sessionId = await identity.sessionId()
  const bound = await (ctx.cache ?? null)?.take<Ticket>(ticketKey(ticket))
  if (!bound || bound.memberId !== ctx.actor.id || bound.sessionId !== sessionId || bound.hash !== hash || bound.name !== name) {
    await approveFailed(ctx, name, 'no valid confirmation', { hash })
    throw forbidden({ key: 'packages.errors.confirmationLapsed' }, 'Sign in again to approve: that confirmation was used, has expired, or is for another session or package')
  }

  const approvalId = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await lockPackages(tx)
    const [row] = await tx.select().from(modulePackagePending).where(eq(modulePackagePending.name, name))
    if (!row) throw notFound({ key: 'packages.errors.notWaiting' }, 'Nothing of that name is waiting for approval')
    if (row.hash !== hash) throw conflict({ key: 'packages.errors.uploadReplaced' }, 'A newer upload of this package replaced the one you reviewed: review it again')
    const pkg = pendingPackage(row, waitingModuleMjs)
    const [approval] = await tx.insert(moduleApprovals)
      .values({ name, version: pkg.version, hash, checks, approvedBy: teamMemberIdOf(ctx) })
      .returning({ id: moduleApprovals.id })
    const { summary, on } = await storePackage(tx, ctx, { pkg, file: row.package, fileContents: new Map(Object.entries(waitingResolved.files)), signedBy: null, approvalId: approval!.id, accepted })
    await tx.delete(modulePackagePending).where(eq(modulePackagePending.name, name))
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'packages.approve',
      targetType: 'package',
      targetId: name,
      summary: summary.previousVersion
        ? `Approved the ${name} package ${pkg.version}, replacing ${summary.previousVersion} (trusted, approved)`
        : `Approved the ${name} package ${pkg.version} (trusted, approved)`,
      meta: {
        approvalId: approval!.id,
        version: pkg.version,
        hash,
        findings: checks.findings.map(finding => finding.id),
        capabilities: summary.consent.capabilities.map(item => ({ name: item.name, need: item.need, on: item.need === 'required' || on.has(item.name), lines: item.lines })),
        uses: summary.uses,
        replaces: summary.replaces
      }
    })
    return approval!.id
  })
  return { approvalId }
}

/** Discards a package waiting for approval; nothing installed changes. NOT_FOUND. Audit `packages.approval-discarded`. */
export async function discardPendingApproval(ctx: ServiceContext, setting: ApprovalSetting, name: string): Promise<void> {
  assertApprovals(ctx, setting)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await lockPackages(tx)
    const [removed] = await tx.delete(modulePackagePending).where(eq(modulePackagePending.name, name)).returning()
    if (!removed) throw notFound({ key: 'packages.errors.notWaiting' }, 'Nothing of that name is waiting for approval')
    await recordAudit(withDb(ctx, tx), ctx, { action: 'packages.approval-discarded', targetType: 'package', targetId: name, summary: `Discarded the ${name} package ${removed.version} waiting for approval`, meta: { version: removed.version, hash: removed.hash } })
  })
}

/**
 * Revokes an approval (design §2.3 step 9): the module is switched off at once, in every container (its processes and
 * schedules stop with it), can't be switched on again, and is left out at the next start (reason `approval`). NOT_FOUND;
 * CONFLICT when it was revoked already. Audit `packages.revoke`, which raises the `modules` alert.
 */
export async function revokeModuleApproval(ctx: ServiceContext, setting: ApprovalSetting, approvalId: string): Promise<void> {
  assertApprovals(ctx, setting)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(approvalId)) throw notFound({ key: 'packages.errors.approvalNotFound' }, 'Approval not found')
  const switchedOff = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await lockPackages(tx)
    // The switch's lock too: nobody switches it on meanwhile.
    await advisoryLock(tx, 'packages')
    const [approval] = await tx.select().from(moduleApprovals).where(eq(moduleApprovals.id, approvalId))
    if (!approval) throw notFound({ key: 'packages.errors.approvalNotFound' }, 'Approval not found')
    if (approval.revokedAt) throw conflict({ key: 'packages.errors.approvalRevokedAlready' }, 'This approval was revoked already')
    await tx.update(moduleApprovals).set({ revokedAt: new Date() }).where(eq(moduleApprovals.id, approvalId))
    const [installed] = await tx.select({ name: modulePackages.name }).from(modulePackages).where(eq(modulePackages.approvalId, approvalId))
    const off = installed ? (await tx.update(modulesTable).set({ enabled: false, updatedAt: new Date() }).where(eq(modulesTable.name, installed.name)).returning({ name: modulesTable.name })).length > 0 : false
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'packages.revoke',
      targetType: 'package',
      targetId: approval.name,
      summary: `Revoked the approval of the ${approval.name} package ${approval.version}${installed ? ', and switched it off' : ''}`,
      meta: { approvalId, version: approval.version, hash: approval.hash, installed: !!installed }
    })
    return off
  })
  await refreshInstalledModuleSwitch(ctx)
  // Every container switches it off at once; the workers stop its processes and skip its schedules (decision 0007 point 3).
  if (switchedOff) announce(ctx, 'packages', 'disabled')
}

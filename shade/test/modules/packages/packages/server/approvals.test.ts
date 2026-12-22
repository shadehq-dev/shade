// The alert rule it raises, registered by its part as the API loads it (review foundation 9).
import '../../../../../modules/packages/packages/server/alerts.ts'
import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { moduleActor } from '../../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { manualClock, memoryCoordination, type ManualClock } from '../../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { packageHash } from '../../../../../kernel/modules/signing.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { checkAlerts, listAlerts } from '../../../../../modules/errors/errors/server/alerts.ts'
import type { TeamMember } from '../../../../../modules/team/team/shared/auth.ts'
import { createTeamAuth, type TeamAuth } from '../../../../../modules/team/team/server/auth-loader.ts'
import { confirmTwoFactor, createTeamMember, signIn, startTwoFactor, verifyTwoFactor } from '../../../../../modules/team/team/server/team.ts'
import { approvalReview, approveModulePackage, discardPendingApproval, listPendingApprovals, NEEDS_SECOND_FACTOR, reauthenticateForApproval, revokeModuleApproval, submitForApproval, teamIdentity, type ApprovalSetting } from '../../../../../modules/packages/packages/server/approvals.ts'
import { moduleApprovals, modulePackagePending } from '../../../../../modules/packages/packages/server/approvals.sql.ts'
import { installModulePackage, modulePackagesForStart } from '../../../../../modules/packages/packages/server/packages.ts'
import { listModulePackages } from '../../../../../modules/packages/packages/server/package-versions.ts'
import { modulePackages } from '../../../../../modules/packages/packages/server/packages.sql.ts'
import { modules as modulesTable } from '../../../../../modules/packages/packages/server/modules.sql.ts'
import { generateModuleKeys, signModuleFile } from '../../../../../modules/packages/packages/server/signatures.ts'
import type { InstallModulePackageConsent, PackageConsentInput } from '../../../../../modules/packages/packages/shared/capabilities.ts'
import { cookiesOf, totp } from '../../../../testing/team-auth.ts'
import { testContext } from '../../../../testing/context.ts'

/** The admin's consent to trust a package, with what its consent screen listed. */
const trusting = (accepted?: PackageConsentInput): InstallModulePackageConsent => ({ acceptTrusted: true, ...(accepted ? { accepted } : {}) })

/*
 * The approval flow (decision 0011 point 6; module platform design §2.3, §8): a server package no trusted key signed is
 * trusted for exactly its hash once an admin approved it, after signing in again with the password and two-factor or a
 * passkey; only while the operator switched approvals on. Real team sign-in (Better Auth) and real two-factor codes.
 */

const PASSWORD = 'a long enough password'
const ON: ApprovalSetting = { approvalsOn: true }
const OFF: ApprovalSetting = { approvalsOn: false }

/**
 * An unsigned server package (format 3), made in the test: no key signed it. Returns the manifest (its files as hash
 * refs) and each file's bytes, keyed by path, as the services take them.
 */
const serverPackage = (version = '1.0.0', changes: Record<string, unknown> = {}) => {
  const texts: Record<string, string> = {
    'module.mjs': 'import { readFile } from "node:fs/promises"\nexport default { name: "approve-probe", version: "1.0.0", description: "x" }\nconst docs = "https://example.org/docs"\n'
  }
  const manifest = {
    format: 3,
    name: 'approve-probe',
    version,
    shade: '*',
    description: 'A module to approve',
    capabilities: {},
    uses: [],
    dashPlaces: {},
    bundled: ['lodash@4.17.20', 'zod-extra@1.0.0'],
    ...changes,
    files: Object.entries(texts).map(([path, text]) => ({ path, hash: createHash('sha256').update(text, 'utf8').digest('hex'), size: text.length }))
  }
  const files = new Map(Object.entries(texts).map(([path, text]) => [path, Buffer.from(text, 'utf8')]))
  return { manifest, files }
}

describe('the approval flow (decision 0011)', () => {
  let test: TestDatabase
  let auth: TeamAuth
  let clock: ManualClock
  let ports: ReturnType<typeof memoryCoordination>
  /** Ann: an admin with two-factor, signed in (`cookie`), with her authenticator app's link and backup codes. */
  let ann: TeamMember
  let annCookie: Headers
  let annApp: { totpURI: string, backupCodes: string[] }

  const context = (actor: ServiceContext['actor']): ServiceContext => testContext(test.db, {
    actor,
    cache: ports.cache,
    messages: ports.messages,
    counters: ports.counters,
    trustedModuleKeys: []
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const as = (member: TeamMember) => context({ id: member.id, role: member.role, name: member.name })
  const identityOf = (member: TeamMember, cookie: Headers) => teamIdentity(auth, as(member), cookie)
  /** Each code once: a fresh 30-second step each time, as an authenticator app shows them. */
  let step = 0
  const code = () => totp(annApp.totpURI, Date.now() + 30_000 * (step++ % 2))

  const signInAs = async (email: string) => cookiesOf((await signIn(context(null), auth, { email, password: PASSWORD }, new Headers())).headers)
  async function withTwoFactor(member: TeamMember, email: string) {
    const cookie = await signInAs(email)
    const setup = await startTwoFactor(as(member), auth, { password: PASSWORD }, cookie)
    const confirmed = await confirmTwoFactor(as(member), auth, { code: totp(setup.totpURI) }, cookie)
    return { cookie: confirmed.headers.getSetCookie().length ? cookiesOf(confirmed.headers) : cookie, setup }
  }

  /** Signs Ann in again and approves `file` as she would on the screen: every finding acknowledged, her name typed. */
  async function approveAsAnn(file: Record<string, unknown>): Promise<string> {
    const hash = packageHash(file)
    const review = await approvalReview(as(ann), ON, identityOf(ann, annCookie), String(file.name))
    const { ticket } = await reauthenticateForApproval(as(ann), ON, identityOf(ann, annCookie), { name: String(file.name), hash, password: PASSWORD, code: code() })
    const { approvalId } = await approveModulePackage(as(ann), ON, identityOf(ann, annCookie), String(file.name), {
      hash,
      ticket,
      confirm: String(file.name),
      accepted: { capabilities: {}, uses: [] },
      acknowledged: review.checks.findings.map(finding => finding.id)
    })
    return approvalId
  }

  beforeEach(async () => {
    test = await createTestDatabase()
    auth = await createTeamAuth({ db: test.db, secret: 'test-secret-'.repeat(4), baseURL: 'http://localhost:3000' })
    clock = manualClock(Date.now())
    ports = memoryCoordination(clock)
    ann = await createTeamMember(system(), { email: 'ann@example.com', name: 'Ann', role: 'admin', password: PASSWORD })
    const enabled = await withTwoFactor(ann, 'ann@example.com')
    annCookie = enabled.cookie
    annApp = enabled.setup
  })
  afterEach(async () => {
    await test.drop()
  })

  it('answers NOT_FOUND to every approval call while approvals are off', async () => {
    const { manifest, files } = serverPackage()
    for (const ctx of [as(ann), context({ id: ann.id, role: 'editor', name: 'Ed' }), context(null)]) {
      const identity = teamIdentity(auth, ctx, annCookie)
      await expect(submitForApproval(ctx, OFF, manifest, files)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(listPendingApprovals(ctx, OFF)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(approvalReview(ctx, OFF, identity, 'approve-probe')).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(reauthenticateForApproval(ctx, OFF, identity, { name: 'approve-probe', hash: packageHash(manifest), password: PASSWORD, code: '123456' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(approveModulePackage(ctx, OFF, identity, 'approve-probe', { hash: packageHash(manifest), ticket: 'x', confirm: 'approve-probe', acknowledged: [] })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(discardPendingApproval(ctx, OFF, 'approve-probe')).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(revokeModuleApproval(ctx, OFF, '00000000-0000-4000-8000-0000000000a1')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }
    // Nothing was stored, nothing audited.
    expect(await test.owner.select().from(modulePackagePending)).toEqual([])
    expect((await listAudit(system(), {})).items.filter(item => item.action.startsWith('packages.'))).toEqual([])
  })

  it('approves only after signing in again within five minutes: the password with two-factor or a passkey, never the password alone', async () => {
    const { manifest, files } = serverPackage()
    const hash = packageHash(manifest)
    const pending = await submitForApproval(as(ann), ON, manifest, files)
    expect(pending).toMatchObject({ name: 'approve-probe', version: '1.0.0', hash, uploadedBy: 'Ann' })
    const identity = identityOf(ann, annCookie)
    const attempt = (input: Record<string, unknown>) => reauthenticateForApproval(as(ann), ON, identity, { name: 'approve-probe', hash, password: PASSWORD, ...input } as never)

    // The password alone, or with both a code and a passkey: refused by the input, before anything is checked.
    await expect(reauthenticateForApproval(as(ann), ON, identity, { name: 'approve-probe', hash, password: PASSWORD })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(attempt({ code: code(), passkey: { id: 'x' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    // A wrong password with the right code, the right password with a wrong code, a passkey she doesn't have.
    await expect(attempt({ password: 'not the password', code: code() })).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringContaining('not right') })
    await expect(attempt({ code: '000000' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(attempt({ passkey: { id: 'AAAA', rawId: 'AAAA', type: 'public-key', response: {} } })).rejects.toMatchObject({ code: 'VALIDATION' })
    const failures = await listAudit(system(), { action: 'packages.approve-failed' })
    expect(failures.items).toHaveLength(3)

    // The password and a code from her app: a ticket for five minutes.
    const first = await attempt({ code: code() })
    expect(first.ticket).toMatch(/^[\w-]{43}$/)
    expect(Date.parse(first.expiresAt) - Date.now()).toBeLessThanOrEqual(5 * 60_000)
    // Kept only as its hash.
    expect(await ports.cache.get(`plugins:approval-ticket:${first.ticket}`)).toBeNull()
    // Five minutes later it is gone.
    await clock.advance(5 * 60_000 + 1)
    const approve = (ticket: string) => approveModulePackage(as(ann), ON, identity, 'approve-probe', { hash, ticket, confirm: 'approve-probe', acknowledged: [] })
    const review = await approvalReview(as(ann), ON, identity, 'approve-probe')
    const everyFinding = review.checks.findings.map(finding => finding.id)
    await expect(approveModulePackage(as(ann), ON, identity, 'approve-probe', { hash, ticket: first.ticket, confirm: 'approve-probe', acknowledged: everyFinding })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // A backup code works too, once; within the five minutes the approval goes through.
    const second = await attempt({ code: annApp.backupCodes[0]! })
    // The module's name typed, and every finding acknowledged, are needed too.
    await expect(approveModulePackage(as(ann), ON, identity, 'approve-probe', { hash, ticket: second.ticket, confirm: 'approve', acknowledged: everyFinding })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(approve(second.ticket)).rejects.toMatchObject({ code: 'VALIDATION', message: 'Acknowledge every finding of the checks' })
    const { approvalId } = await approveModulePackage(as(ann), ON, identity, 'approve-probe', { hash, ticket: second.ticket, confirm: 'approve-probe', acknowledged: everyFinding })
    expect(approvalId).toBeTruthy()
    await expect(attempt({ code: annApp.backupCodes[0]! })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('limits signing in again to five attempts per team member in a quarter hour, each failure audited', async () => {
    const { manifest, files } = serverPackage()
    await submitForApproval(as(ann), ON, manifest, files)
    const identity = identityOf(ann, annCookie)
    const attempt = (password: string) => reauthenticateForApproval(as(ann), ON, identity, { name: 'approve-probe', hash: packageHash(manifest), password, code: code() })
    for (let tries = 0; tries < 5; tries++) await expect(attempt('wrong password!')).rejects.toMatchObject({ code: 'VALIDATION' })
    // The sixth, even with the right password, waits.
    await expect(attempt(PASSWORD)).rejects.toMatchObject({ code: 'RATE_LIMITED' })
    const failures = (await listAudit(system(), { action: 'packages.approve-failed' })).items
    expect(failures.map(item => item.meta?.reason)).toEqual(['too many attempts', ...Array(5).fill('wrong password or second factor')])
  })

  it('refuses signing in again as UNAVAILABLE while its attempts cannot be counted, before the password is checked', async () => {
    const { manifest, files } = serverPackage()
    await submitForApproval(as(ann), ON, manifest, files)
    let checked = 0
    const identity = {
      ...identityOf(ann, annCookie),
      confirm: async () => {
        checked++
        return null
      }
    }
    const input = { name: 'approve-probe', hash: packageHash(manifest), password: PASSWORD, code: code() }
    const withoutCounters = as(ann)
    delete withoutCounters.counters
    await expect(reauthenticateForApproval(withoutCounters, ON, identity, input)).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    const down = {
      hit: async () => {
        throw new Error('Redis is not connected (reconnecting)')
      },
      peek: async () => 0,
      reset: async () => {}
    }
    await expect(reauthenticateForApproval(Object.assign(as(ann), { counters: down }), ON, identity, input)).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    expect(checked).toBe(0)
  })

  it('refuses an admin with neither two-factor nor a passkey, and tells them to set one up', async () => {
    const bob = await createTeamMember(system(), { email: 'bob@example.com', name: 'Bob', role: 'admin', password: PASSWORD })
    const bobCookie = await signInAs('bob@example.com')
    const { manifest, files } = serverPackage()
    await submitForApproval(as(bob), ON, manifest, files)
    // The screen knows before it asks anything.
    const review = await approvalReview(as(bob), ON, identityOf(bob, bobCookie), 'approve-probe')
    expect(review.factors).toEqual({ twoFactor: false, passkey: false })
    expect(NEEDS_SECOND_FACTOR).toBe('Set up two-factor or a passkey on your account page before you approve a module')
    // His right password and any code: refused with the same words, audited.
    await expect(reauthenticateForApproval(as(bob), ON, identityOf(bob, bobCookie), { name: 'approve-probe', hash: packageHash(manifest), password: PASSWORD, code: '123456' }))
      .rejects.toMatchObject({ code: 'FORBIDDEN', message: NEEDS_SECOND_FACTOR })
    expect((await listAudit(system(), { action: 'packages.approve-failed' })).items[0]).toMatchObject({ meta: { reason: 'no second factor' } })
    // Ann has two-factor: her screen asks for her code.
    expect((await approvalReview(as(ann), ON, identityOf(ann, annCookie), 'approve-probe')).factors).toEqual({ twoFactor: true, passkey: false })
  })

  it('uses a ticket once, for one session and one package hash', async () => {
    const { manifest, files } = serverPackage()
    const hash = packageHash(manifest)
    await submitForApproval(as(ann), ON, manifest, files)
    const review = await approvalReview(as(ann), ON, identityOf(ann, annCookie), 'approve-probe')
    const acknowledged = review.checks.findings.map(finding => finding.id)
    const ticketFor = async (cookie: Headers, forHash = hash) => (await reauthenticateForApproval(as(ann), ON, identityOf(ann, cookie), { name: 'approve-probe', hash: forHash, password: PASSWORD, code: code() })).ticket
    const approve = (cookie: Headers, ticket: string, forHash = hash, member = ann) =>
      approveModulePackage(as(member), ON, identityOf(member, cookie), 'approve-probe', { hash: forHash, ticket, confirm: 'approve-probe', acknowledged })

    // Another session of Ann's (another browser) can't use it, and that used it up: the first session can't either.
    const pendingCode = cookiesOf((await signIn(context(null), auth, { email: 'ann@example.com', password: PASSWORD }, new Headers())).headers)
    const otherSession = cookiesOf((await verifyTwoFactor(context(null), auth, { code: code() }, pendingCode)).headers)
    const stolen = await ticketFor(annCookie)
    await expect(approve(otherSession, stolen)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(approve(annCookie, stolen)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Nor another admin.
    const bob = await createTeamMember(system(), { email: 'bob@example.com', name: 'Bob', role: 'admin', password: PASSWORD })
    await expect(approve(await signInAs('bob@example.com'), await ticketFor(annCookie), hash, bob)).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // A ticket for one hash, when a newer upload replaced the package meanwhile: refused (and used up).
    const forOld = await ticketFor(annCookie)
    const newer = serverPackage('1.0.1')
    await submitForApproval(as(ann), ON, newer.manifest, newer.files)
    const newerAcknowledged = (await approvalReview(as(ann), ON, identityOf(ann, annCookie), 'approve-probe')).checks.findings.map(finding => finding.id)
    await expect(approveModulePackage(as(ann), ON, identityOf(ann, annCookie), 'approve-probe', { hash: packageHash(newer.manifest), ticket: forOld, confirm: 'approve-probe', acknowledged: newerAcknowledged }))
      .rejects.toMatchObject({ code: 'FORBIDDEN' })
    // The old hash is no longer waiting at all.
    await expect(approve(annCookie, forOld)).rejects.toMatchObject({ code: 'CONFLICT' })

    // A replayed ticket: the first use approves, the second finds it gone.
    const ticket = await ticketFor(annCookie, packageHash(newer.manifest))
    await approveModulePackage(as(ann), ON, identityOf(ann, annCookie), 'approve-probe', { hash: packageHash(newer.manifest), ticket, confirm: 'approve-probe', acknowledged: newerAcknowledged })
    const latestPackage = serverPackage('1.0.2')
    await submitForApproval(as(ann), ON, latestPackage.manifest, latestPackage.files)
    const latest = packageHash(latestPackage.manifest)
    await expect(approveModulePackage(as(ann), ON, identityOf(ann, annCookie), 'approve-probe', { hash: latest, ticket, confirm: 'approve-probe', acknowledged: newerAcknowledged }))
      .rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await listAudit(system(), { action: 'packages.approve-failed' })).items.map(item => item.meta?.reason)).toEqual(Array(5).fill('no valid confirmation'))
  })

  it('keeps the ticket when the consent misses what the package asks: it is checked before the ticket is taken', async () => {
    const { manifest, files } = serverPackage('1.0.0', { uses: ['media.read'] })
    const hash = packageHash(manifest)
    await submitForApproval(as(ann), ON, manifest, files)
    const acknowledged = (await approvalReview(as(ann), ON, identityOf(ann, annCookie), 'approve-probe')).checks.findings.map(finding => finding.id)
    const { ticket } = await reauthenticateForApproval(as(ann), ON, identityOf(ann, annCookie), { name: 'approve-probe', hash, password: PASSWORD, code: code() })
    const approve = (uses: string[]) => approveModulePackage(as(ann), ON, identityOf(ann, annCookie), 'approve-probe', { hash, ticket, confirm: 'approve-probe', accepted: { capabilities: {}, uses }, acknowledged })

    // The new use left unticked: refused, and the ticket stays for the corrected consent.
    await expect(approve([])).rejects.toMatchObject({ code: 'VALIDATION' })
    await approve(['media.read'])
    expect((await test.owner.select().from(modulePackages).where(eq(modulePackages.name, 'approve-probe')))[0]?.version).toBe('1.0.0')
    expect((await listAudit(system(), { action: 'packages.approve-failed' })).items).toEqual([])
  })

  it('records the hash, the approver and the time, audits packages.approve and raises the modules alert', async () => {
    const { manifest, files } = serverPackage()
    await submitForApproval(as(ann), ON, manifest, files)
    const review = await approvalReview(as(ann), ON, identityOf(ann, annCookie), 'approve-probe')
    // The checks, from the package alone: the risky import, the bundled lodash on the shipped list, the host it names.
    expect(review.checks.findings.map(finding => finding.id)).toEqual(['import:node:fs/promises', 'advisory:lodash@4.17.20:GHSA-35jh-r3h4-6jhm', 'advisory:lodash@4.17.20:GHSA-r5fr-rjxr-66jc', 'host:example.org'])
    expect(review.summary).toMatchObject({ name: 'approve-probe', signedBy: null, replaces: null })
    const before = Date.now()
    const approvalId = await approveAsAnn(manifest)

    const [approval] = await test.owner.select().from(moduleApprovals).where(eq(moduleApprovals.id, approvalId))
    expect(approval).toMatchObject({ name: 'approve-probe', version: '1.0.0', hash: packageHash(manifest), approvedBy: ann.id, revokedAt: null })
    expect(approval!.approvedAt.getTime()).toBeGreaterThanOrEqual(before - 1000)
    expect(approval!.checks).toMatchObject({ findings: review.checks.findings })
    // Installed without a signature, with its approval; no longer waiting.
    const [installed] = await test.owner.select().from(modulePackages).where(eq(modulePackages.name, 'approve-probe'))
    expect(installed).toMatchObject({ version: '1.0.0', signedBy: null, approvalId, installedBy: ann.id })
    expect(await test.owner.select().from(modulePackagePending)).toEqual([])
    expect((await listModulePackages(as(ann), {})).packages[0]).toMatchObject({ signedBy: null, approval: { approvedBy: 'Ann', revoked: false } })

    const [audit] = (await listAudit(system(), { action: 'packages.approve' })).items
    expect(audit).toMatchObject({ targetId: 'approve-probe', meta: { approvalId, version: '1.0.0', hash: packageHash(manifest), findings: review.checks.findings.map(finding => finding.id) } })
    // Every admin is told (decision 0018).
    expect(await checkAlerts(system())).toContain('packages')
    expect((await listAlerts(system())).find(alert => alert.rule === 'packages')?.items.join(' ')).toContain('Approved the approve-probe package 1.0.0')
  })

  it('keeps the approved version running until a new version is approved', async () => {
    const first = serverPackage()
    await submitForApproval(as(ann), ON, first.manifest, first.files)
    await approveAsAnn(first.manifest)
    const start = () => modulePackagesForStart(test, [], { approvalsOn: true })
    expect((await start()).packages.map(pkg => pkg.pkg.version)).toEqual(['1.0.0'])
    expect((await start()).trust['approve-probe']).toMatchObject({ level: 'trusted', by: 'approval', hash: packageHash(first.manifest), approvedBy: ann.id })

    // A new version waits, and the approved one keeps running meanwhile.
    const second = serverPackage('1.1.0')
    await submitForApproval(as(ann), ON, second.manifest, second.files)
    expect((await start()).packages.map(pkg => pkg.pkg.version)).toEqual(['1.0.0'])
    expect((await test.owner.select().from(modulePackages))[0]).toMatchObject({ version: '1.0.0' })

    await approveAsAnn(second.manifest)
    expect((await start()).packages.map(pkg => pkg.pkg.version)).toEqual(['1.1.0'])
    expect((await start()).trust['approve-probe']).toMatchObject({ by: 'approval', hash: packageHash(second.manifest) })
  })

  it('leaves a package changed after its approval out at the next start: one changed byte is another hash (decision 0011)', async () => {
    const { manifest, files } = serverPackage()
    await submitForApproval(as(ann), ON, manifest, files)
    await approveAsAnn(manifest)
    // The stored manifest changed behind SHADE's back: the approval covers its hash (the file hashes with it), so one
    // changed byte is another hash and no longer the package an admin approved.
    await test.owner.update(modulePackages).set({ package: { ...manifest, description: 'Changed behind SHADE\'s back' } }).where(eq(modulePackages.name, 'approve-probe'))
    const { packages, skipped } = await modulePackagesForStart(test, [], { approvalsOn: true })
    expect(packages).toEqual([])
    expect(skipped).toEqual([{ name: 'approve-probe', version: '1.0.0', reason: 'approval', detail: 'This version of approve-probe is not the one an admin approved' }])
  })

  it('ignores approvals while SHADE_PACKAGE_APPROVAL is off: an approved package is left out at start, saying so', async () => {
    const { manifest, files } = serverPackage()
    await submitForApproval(as(ann), ON, manifest, files)
    await approveAsAnn(manifest)
    const { packages, skipped, trust } = await modulePackagesForStart(test, [], { approvalsOn: false })
    expect(packages).toEqual([])
    expect(trust).toEqual({})
    expect(skipped[0]).toMatchObject({ reason: 'approval', detail: 'Approvals are switched off on this instance (SHADE_PACKAGE_APPROVAL), so a package an admin approved does not run' })
  })

  it('never lets a module\'s own actor approve, install or revoke (packages.* is never grantable)', async () => {
    const { manifest, files } = serverPackage()
    await submitForApproval(as(ann), ON, manifest, files)
    const plugin = context(moduleActor('approve-probe'))
    const identity = teamIdentity(auth, plugin, annCookie)
    const newer = serverPackage('2.0.0')
    await expect(submitForApproval(plugin, ON, newer.manifest, newer.files)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listPendingApprovals(plugin, ON)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(approvalReview(plugin, ON, identity, 'approve-probe')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(reauthenticateForApproval(plugin, ON, identity, { name: 'approve-probe', hash: packageHash(manifest), password: PASSWORD, code: code() })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(approveModulePackage(plugin, ON, identity, 'approve-probe', { hash: packageHash(manifest), ticket: 'x', confirm: 'approve-probe', acknowledged: [] })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(discardPendingApproval(plugin, ON, 'approve-probe')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(installModulePackage(plugin, manifest, trusting(), files)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const approvalId = await approveAsAnn(manifest)
    await expect(revokeModuleApproval(plugin, ON, approvalId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Nor an editor, nor anyone signed out.
    const ed = await createTeamMember(system(), { email: 'ed@example.com', name: 'Ed', role: 'editor', password: PASSWORD })
    await expect(revokeModuleApproval(as(ed), ON, approvalId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listPendingApprovals(as(ed), ON)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(revokeModuleApproval(context(null), ON, approvalId)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect((await test.owner.select().from(moduleApprovals))[0]).toMatchObject({ revokedAt: null })
  })

  it('leaves a revoked package out at the next start, with the reason', async () => {
    const { manifest, files } = serverPackage()
    await submitForApproval(as(ann), ON, manifest, files)
    const approvalId = await approveAsAnn(manifest)
    await test.owner.insert(modulesTable).values({ name: 'approve-probe', enabled: true })
    const published: string[] = []
    await ports.messages.subscribe('packages', message => published.push(message.kind))

    await revokeModuleApproval(as(ann), ON, approvalId)
    // Switched off at once, in every container: its processes and schedules stop with it.
    expect((await test.owner.select().from(modulesTable))[0]).toMatchObject({ enabled: false })
    await clock.advance(0)
    expect(published).toContain('disabled')
    expect((await listAudit(system(), { action: 'packages.revoke' })).items[0]).toMatchObject({ targetId: 'approve-probe', meta: { approvalId, hash: packageHash(manifest) } })
    expect(await checkAlerts(system())).toContain('packages')
    await expect(revokeModuleApproval(as(ann), ON, approvalId)).rejects.toMatchObject({ code: 'CONFLICT' })

    const { packages, skipped } = await modulePackagesForStart(test, [], { approvalsOn: true })
    expect(packages).toEqual([])
    expect(skipped).toEqual([{ name: 'approve-probe', version: '1.0.0', reason: 'approval', detail: `Its approval was revoked on ${new Date().toISOString().slice(0, 10)}` }])
    expect((await listModulePackages(as(ann), {})).packages[0]).toMatchObject({ approval: { revoked: true } })
  })

  it('never approves a sandbox package or one that claims trust: they stay what they are', async () => {
    // A sandbox package (format 1) is always untrusted (decision 0011 point 7).
    const sandbox = { format: 1, formatVersion: 2, name: 'greeter', version: '1.0.0', description: 'Greets', capabilities: {}, routes: [], code: 'export default {}' }
    await expect(submitForApproval(as(ann), ON, sandbox, new Map<string, Buffer>())).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'format', message: expect.stringContaining('always runs untrusted') }] })
    // A package claiming trust itself is refused, as at install.
    for (const key of ['trust', 'trusted', 'approval']) {
      const claiming = serverPackage()
      await expect(submitForApproval(as(ann), ON, { ...claiming.manifest, [key]: true }, claiming.files)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: key }] })
    }
    // A package a trusted key signed is installed, not approved.
    const keys = generateModuleKeys()
    const toSign = serverPackage()
    const signed = signModuleFile(toSign.manifest, keys.privateKeyPem, 'rg-digital')
    await expect(submitForApproval(Object.assign(as(ann), { trustedModuleKeys: [{ name: 'rg-digital', publicKey: keys.publicKey }] }), ON, signed, toSign.files))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'signature' }] })
    // And an unsigned package can't be installed around the approval.
    const unsigned = serverPackage()
    await expect(installModulePackage(as(ann), unsigned.manifest, trusting(), unsigned.files)).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringContaining('approve') })
    expect(await test.owner.select().from(modulePackagePending)).toEqual([])
  })
})

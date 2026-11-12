import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import type { EmailDriver } from '../../../../features/email/server/drivers/types.ts'
import { updateEmailSettings } from '../../../../features/email/server/email.ts'
import { verifyPassword } from '../../../../features/team/server/crypto.ts'
import { confirmEmailChange, requestEmailChange, requestPasswordReset, resetPasswordWithLink, sendInvitation } from '../../../../features/team/server/password-links.ts'
import { changePassword, createTeamMember, getCurrentTeamMember, resetTwoFactor, updateOwnProfile, updateTeamMember } from '../../../../features/team/server/team.ts'
import type { TeamAuth } from '../../../../features/team/server/auth-loader.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

const vault = createVault('a-test-secret-that-is-long-enough-to-use')

describe.skipIf(!TEST_DATABASE_URL)('password links', () => {
  let test: TestDatabase
  let sent: Parameters<EmailDriver['send']>[0][]

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    sent = []
    for (const table of [tables.authVerifications, tables.authSessions, tables.authAccounts, tables.providerSettings, tables.auditLog, tables.teamMembers]) await test.db.delete(table)
  })

  const ctx = (actor: ServiceContext['actor'] = null): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: actor ? 'admin' : 'api',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    vault,
    adminUrl: 'https://admin.example.org',
    mail: { send: async message => void sent.push(message) }
  })
  const system = () => ctx({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const emailOn = () => updateEmailSettings(system(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: '' } })
  const tokenIn = (text: string) => /\/reset-password\?token=([\w-]+)/.exec(text)?.[1] ?? ''
  const passwordOf = async (userId: string) => (await test.db.select().from(tables.authAccounts)).find(row => row.userId === userId)?.password ?? ''

  it('sends a reset link to an active editor, and lets it set a new password once', async () => {
    await emailOn()
    const bea = await createTeamMember(system(), { email: 'bea@example.org', name: 'Bea', role: 'editor', password: 'een-oud-wachtwoord' })
    await test.db.insert(tables.authSessions).values({ userId: bea.id, token: 'session-1', expiresAt: new Date(Date.now() + 60_000) })

    expect(await requestPasswordReset(ctx(), { email: 'Bea@Example.org' })).toEqual({ ok: true })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: ['bea@example.org'] })
    expect(sent[0]!.text).toContain('https://admin.example.org/reset-password?token=')
    const token = tokenIn(sent[0]!.text)
    // Only the token's hash is stored.
    expect(JSON.stringify(await test.db.select().from(tables.authVerifications))).not.toContain(token)

    expect(await resetPasswordWithLink(ctx(), { token, newPassword: 'een-nieuw-wachtwoord' })).toEqual({ ok: true })
    expect(await verifyPassword('een-nieuw-wachtwoord', await passwordOf(bea.id))).toBe(true)
    expect(await test.db.$count(tables.authSessions)).toBe(0) // every session ended
    await expect(resetPasswordWithLink(ctx(), { token, newPassword: 'nog-een-wachtwoord' })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'token', key: 'team.errors.linkInvalid' }] })

    const entries = (await listAudit(system(), { action: 'team.password' })).items.map(item => item.summary)
    expect(entries).toEqual(expect.arrayContaining(['Asked for a password reset link', 'Set own password with an emailed link']))
  })

  it('forgets every password link once the address it went to no longer belongs to the member, or an admin sets the password', async () => {
    await emailOn()
    const admin = await createTeamMember(system(), { email: 'ann@example.org', name: 'Ann', role: 'admin', password: 'een-lang-wachtwoord' })
    const asAnn = ctx({ id: admin.id, role: 'admin', name: 'Ann' })
    const linkSent = () => tokenIn(sent.at(-1)!.text)
    const refused = (token: string) => expect(resetPasswordWithLink(ctx(), { token, newPassword: 'een-overgenomen-wachtwoord' })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'token' }] })

    // An invitation to a mistyped address, then corrected by the admin: the first mailbox's link no longer works.
    const cas = await createTeamMember(asAnn, { email: 'cas@exampel.org', name: 'Cas', role: 'editor', invite: true })
    const toTypo = linkSent()
    await updateTeamMember(asAnn, cas.id, { email: 'cas@example.org' })
    await refused(toTypo)

    // A reset link to the old mailbox, then the member's own email change: the old link goes.
    const bea = await createTeamMember(system(), { email: 'bea@example.org', name: 'Bea', role: 'editor', password: 'een-oud-wachtwoord' })
    await requestPasswordReset(ctx(), { email: 'bea@example.org' })
    const toOld = linkSent()
    await requestEmailChange(ctx({ id: bea.id, role: 'editor', name: 'Bea' }), { email: 'bea.new@example.org', currentPassword: 'een-oud-wachtwoord' })
    const change = /\/confirm-email\?token=([\w-]+)/.exec(sent.find(message => message.to[0] === 'bea.new@example.org')!.text)?.[1] ?? ''
    await confirmEmailChange(ctx(), { token: change })
    await refused(toOld)

    // An admin sets the password: links sent before stop working too.
    await requestPasswordReset(ctx(), { email: 'bea.new@example.org' })
    const before = linkSent()
    await changePassword(asAnn, undefined as unknown as TeamAuth, { userId: bea.id, newPassword: 'een-gezet-wachtwoord' }, new Headers())
    await refused(before)
  })

  it('never tells whether an account exists, and sends nothing to unknown, inactive or AI accounts', async () => {
    await emailOn()
    await createTeamMember(system(), { email: 'old@example.org', name: 'Old', role: 'editor', password: 'een-oud-wachtwoord' })
    await test.db.update(tables.teamMembers).set({ active: false })
    await createTeamMember(system(), { email: 'bot@example.org', name: 'Bot', role: 'ai' })
    for (const email of ['nobody@example.org', 'old@example.org', 'bot@example.org']) expect(await requestPasswordReset(ctx(), { email })).toEqual({ ok: true })
    expect(sent).toEqual([])
  })

  it('refuses expired and made-up links', async () => {
    await emailOn()
    const bea = await createTeamMember(system(), { email: 'bea@example.org', name: 'Bea', role: 'editor', password: 'een-oud-wachtwoord' })
    await requestPasswordReset(ctx(), { email: 'bea@example.org' })
    await test.db.update(tables.authVerifications).set({ expiresAt: new Date(Date.now() - 1000) })
    await expect(resetPasswordWithLink(ctx(), { token: tokenIn(sent[0]!.text), newPassword: 'een-nieuw-wachtwoord' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(resetPasswordWithLink(ctx(), { token: 'x'.repeat(43), newPassword: 'een-nieuw-wachtwoord' })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await verifyPassword('een-oud-wachtwoord', await passwordOf(bea.id))).toBe(true)
  })

  it('invites a new editor in their language, with a link that works for a week', async () => {
    const admin = await createTeamMember(system(), { email: 'ann@example.org', name: 'Ann', role: 'admin', password: 'een-lang-wachtwoord' })
    const cas = await createTeamMember(system(), { email: 'cas@example.org', name: 'Cas', role: 'editor' })
    const asAnn = ctx({ id: admin.id, role: 'admin', name: 'Ann' })
    await expect(sendInvitation(asAnn, cas.id)).rejects.toMatchObject({ code: 'CONFLICT' }) // email not set up
    await emailOn()
    await test.db.update(tables.teamMembers).set({ locale: 'nl' })
    expect(await sendInvitation(asAnn, cas.id)).toEqual({ ok: true })
    expect(sent[0]).toMatchObject({ to: ['cas@example.org'], subject: 'Je bent uitgenodigd voor het beheer van My site' })
    const [link] = await test.db.select().from(tables.authVerifications)
    expect(link!.expiresAt.getTime() - Date.now()).toBeGreaterThan(6 * 24 * 60 * 60 * 1000)
    await resetPasswordWithLink(ctx(), { token: tokenIn(sent[0]!.text), newPassword: 'mijn-eerste-wachtwoord' })
    expect(await verifyPassword('mijn-eerste-wachtwoord', await passwordOf(cas.id))).toBe(true)

    await expect(sendInvitation(ctx({ id: cas.id, role: 'editor', name: 'Cas' }), admin.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const bot = await createTeamMember(system(), { email: 'bot@example.org', name: 'Bot', role: 'ai' })
    await expect(sendInvitation(asAnn, bot.id)).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('invites a new user right away when asked (decision 16)', async () => {
    await expect(createTeamMember(system(), { email: 'eva@example.org', name: 'Eva', role: 'editor', invite: true })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await test.db.$count(tables.teamMembers)).toBe(0) // nothing created without email
    await emailOn()
    await expect(createTeamMember(system(), { email: 'eva@example.org', name: 'Eva', role: 'editor', password: 'een-lang-wachtwoord', invite: true })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'invite' }] })
    await expect(createTeamMember(system(), { email: 'bot@example.org', name: 'Bot', role: 'ai', invite: true })).rejects.toMatchObject({ code: 'VALIDATION' })

    await createTeamMember(system(), { email: 'eva@example.org', name: 'Eva', role: 'editor', invite: true })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: ['eva@example.org'] })
    expect(sent[0]!.text).toContain('/reset-password?token=')
  })

  it('keeps a new member whose invitation could not be sent, and says so, so it can be sent again (review F2)', async () => {
    await emailOn()
    // The mail server refuses the invitation (a link mail is never kept to try again).
    const failing: ServiceContext = Object.create(system(), { mail: { value: { send: async () => {
      throw new Error('Connection refused')
    } } } })
    const eva = await createTeamMember(failing, { email: 'eva@example.org', name: 'Eva', role: 'editor', invite: true })
    expect(eva).toMatchObject({ email: 'eva@example.org', invitationSent: false })
    expect(await test.db.$count(tables.teamMembers)).toBe(1)
    // Sent again from the list once email works.
    expect(await sendInvitation(system(), eva.id)).toEqual({ ok: true })
    expect(sent.at(-1)).toMatchObject({ to: ['eva@example.org'] })
  })

  it('lets users change their own name, and their email once the new address confirms it (decision 17)', async () => {
    await emailOn()
    const bea = await createTeamMember(system(), { email: 'bea@example.org', name: 'Bea', role: 'editor', password: 'een-oud-wachtwoord' })
    const asBea = () => ctx({ id: bea.id, role: 'editor', name: 'Bea' })
    expect((await updateOwnProfile(asBea(), { name: 'Bea de Vries' })).name).toBe('Bea de Vries')
    await expect(updateOwnProfile(ctx(), { name: 'X' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })

    await expect(requestEmailChange(asBea(), { email: 'bea.new@example.org', currentPassword: 'fout' })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'currentPassword' }] })
    await createTeamMember(system(), { email: 'bezet@example.org', name: 'Bezet', role: 'editor' })
    await expect(requestEmailChange(asBea(), { email: 'bezet@example.org', currentPassword: 'een-oud-wachtwoord' })).rejects.toMatchObject({ code: 'CONFLICT' })

    expect(await requestEmailChange(asBea(), { email: 'Bea.New@Example.org', currentPassword: 'een-oud-wachtwoord' })).toEqual({ ok: true })
    // The link goes to the new address, a notice to the old one; nothing changed yet.
    expect(sent.map(message => message.to[0])).toEqual(['bea.new@example.org', 'bea@example.org'])
    expect((await getCurrentTeamMember(asBea())).email).toBe('bea@example.org')
    const token = /\/confirm-email\?token=([\w-]+)/.exec(sent[0]!.text)?.[1] ?? ''

    expect(await confirmEmailChange(ctx(), { token })).toEqual({ email: 'bea.new@example.org' })
    expect((await getCurrentTeamMember(asBea())).email).toBe('bea.new@example.org')
    await expect(confirmEmailChange(ctx(), { token })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'token' }] })
    const entries = (await listAudit(system(), { action: 'team.update' })).items.map(item => item.summary)
    expect(entries).toEqual(expect.arrayContaining(['Changed their name to Bea de Vries', 'Asked to change their email to bea.new@example.org', 'Changed their email from bea@example.org to bea.new@example.org']))
  })

  it('does not let admins reset their own two-factor', async () => {
    const ann = await createTeamMember(system(), { email: 'ann@example.org', name: 'Ann', role: 'admin', password: 'een-oud-wachtwoord' })
    await expect(resetTwoFactor(ctx({ id: ann.id, role: 'admin', name: 'Ann' }), ann.id)).rejects.toMatchObject({ code: 'CONFLICT' })
  })
})

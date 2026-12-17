import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { registerServicePortsFor } from '../../../../../kernel/service-ports.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { memoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import type { EmailDriver } from '../../../../../modules/email/email/server/drivers/types.ts'
import { updateEmailSettings } from '../../../../../modules/email/email/server/email.ts'
import { verifyPassword } from '../../../../../kernel/passwords.ts'
import { confirmEmailChange, requestEmailChange, requestPasswordReset, resetPasswordWithLink, sendInvitation } from '../../../../../modules/team/team/server/password-links.ts'
import { changePassword, createTeamMember, getCurrentTeamMember, resetTwoFactor, updateOwnProfile, updateTeamMember } from '../../../../../modules/team/team/server/team.ts'
import type { TeamAuth } from '../../../../../modules/team/team/server/auth-loader.ts'
import { meanwhile } from '../../../../testing/meanwhile.ts'
import { testContext } from '../../../../testing/context.ts'

const vault = createVault('a-test-secret-that-is-long-enough-to-use')

describe('password links', () => {
  let test: TestDatabase
  let sent: Parameters<EmailDriver['send']>[0][]
  /** The rate limits' counters (the password checks on the account steps count on them). */
  let ports: ReturnType<typeof memoryCoordination>

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    sent = []
    ports = memoryCoordination()
    for (const table of [tables.teamLinks, tables.teamVerifications, tables.teamSessions, tables.teamCredentials, tables.providerSettings, tables.auditLog, tables.teamMembers, tables.emailTemplates]) await test.owner.delete(table)
  })

  const ctx = (actor: ServiceContext['actor'] = null): ServiceContext => testContext(test.db, {
    actor,
    via: actor ? 'admin' : 'api',
    counters: ports.counters,
    vault,
    adminUrl: 'https://admin.example.org',
    mail: { send: async message => void sent.push(message) }
  })
  const system = () => ctx({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const emailOn = () => updateEmailSettings(system(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: '' } })
  const tokenIn = (text: string) => /\/reset-password\?token=([\w-]+)/.exec(text)?.[1] ?? ''
  const passwordOf = async (memberId: string) => (await test.owner.select().from(tables.teamCredentials)).find(row => row.memberId === memberId)?.password ?? ''

  it('sends a reset link to an active editor, and lets it set a new password once', async () => {
    await emailOn()
    const bea = await createTeamMember(system(), { email: 'bea@example.org', name: 'Bea', role: 'editor', password: 'een-oud-wachtwoord' })
    await test.owner.insert(tables.teamSessions).values({ memberId: bea.id, token: 'session-1', expiresAt: new Date(Date.now() + 60_000) })

    expect(await requestPasswordReset(ctx(), { email: 'Bea@Example.org' })).toEqual({ ok: true })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: ['bea@example.org'] })
    expect(sent[0]!.text).toContain('https://admin.example.org/reset-password?token=')
    const token = tokenIn(sent[0]!.text)
    // Only the token's hash is stored.
    expect(JSON.stringify(await test.owner.select().from(tables.teamLinks))).not.toContain(token)

    expect(await resetPasswordWithLink(ctx(), { token, newPassword: 'een-nieuw-wachtwoord' })).toEqual({ ok: true })
    expect(await verifyPassword('een-nieuw-wachtwoord', await passwordOf(bea.id))).toBe(true)
    expect(await test.owner.$count(tables.teamSessions)).toBe(0) // every session ended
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
    await changePassword(asAnn, undefined as unknown as TeamAuth, { memberId: bea.id, newPassword: 'een-gezet-wachtwoord' }, new Headers())
    await refused(before)
  })

  it('announces a changed address as an event, for the modules whose records follow it (decision 0013 point 25)', async () => {
    await emailOn()
    const admin = await createTeamMember(system(), { email: 'ann@example.org', name: 'Ann', role: 'admin', password: 'een-lang-wachtwoord' })
    const asAnn = ctx({ id: admin.id, role: 'admin', name: 'Ann' })
    const cas = await createTeamMember(asAnn, { email: 'cas@example.org', name: 'Cas', role: 'editor', password: 'een-lang-wachtwoord' })
    await updateTeamMember(asAnn, cas.id, { name: 'Cas de Vries' })
    const eventsOf = (id: string) => test.owner.select().from(tables.events).where(and(eq(tables.events.name, 'team.member.email-changed'), eq(tables.events.subjectId, id))).orderBy(tables.events.at)
    expect(await eventsOf(cas.id)).toEqual([])

    // An admin's edit, and the member's own change once the new address confirmed it.
    await updateTeamMember(asAnn, cas.id, { email: 'cas.new@example.org' })
    await requestEmailChange(ctx({ id: cas.id, role: 'editor', name: 'Cas' }), { email: 'cas.own@example.org', currentPassword: 'een-lang-wachtwoord' })
    const link = /\/confirm-email\?token=([\w-]+)/.exec(sent.find(message => message.to[0] === 'cas.own@example.org')!.text)?.[1] ?? ''
    await confirmEmailChange(ctx(), { token: link })

    expect((await eventsOf(cas.id)).map(event => [event.subjectType, event.subjectId, event.data])).toEqual([
      ['team-member', cas.id, { from: 'cas@example.org', to: 'cas.new@example.org' }],
      ['team-member', cas.id, { from: 'cas.new@example.org', to: 'cas.own@example.org' }]
    ])
  })

  /** The password links stored for a member. */
  const linksOf = (memberId: string) => test.owner.select().from(tables.teamLinks)
    .where(and(eq(tables.teamLinks.kind, 'password'), eq(tables.teamLinks.memberId, memberId)))

  it('sends no link to an address that changed between the request and the link (concurrency pass CP1)', async () => {
    await emailOn()
    const ann = await createTeamMember(system(), { email: 'ann@example.org', name: 'Ann', role: 'admin', password: 'een-lang-wachtwoord' })
    const asAnn = () => ctx({ id: ann.id, role: 'admin', name: 'Ann' })

    // "Forgot your password" for the old address, while an admin changes it: nothing goes to the old mailbox.
    const bea = await createTeamMember(system(), { email: 'bea@example.org', name: 'Bea', role: 'editor', password: 'een-oud-wachtwoord' })
    expect(await requestPasswordReset(meanwhile(ctx(), () => updateTeamMember(asAnn(), bea.id, { email: 'bea.new@example.org' })), { email: 'bea@example.org' })).toEqual({ ok: true })
    expect(sent).toEqual([])
    expect(await linksOf(bea.id)).toEqual([])

    // An invitation while the address is corrected: refused, so the admin sends it again to the new one.
    const cas = await createTeamMember(system(), { email: 'cas@exampel.org', name: 'Cas', role: 'editor' })
    await expect(sendInvitation(meanwhile(asAnn(), () => updateTeamMember(asAnn(), cas.id, { email: 'cas@example.org' })), cas.id)).rejects.toMatchObject({ code: 'CONFLICT', key: 'team.errors.invitationNotSent' })
    expect(sent).toEqual([])
    expect(await linksOf(cas.id)).toEqual([])
  })

  it('makes an email change wait for a link being issued to the old address, then forgets that link (concurrency pass CP1)', async () => {
    await emailOn()
    const bea = await createTeamMember(system(), { email: 'bea@example.org', name: 'Bea', role: 'editor', password: 'een-oud-wachtwoord' })
    await requestEmailChange(ctx({ id: bea.id, role: 'editor', name: 'Bea' }), { email: 'bea.new@example.org', currentPassword: 'een-oud-wachtwoord' })
    const change = /\/confirm-email\?token=([\w-]+)/.exec(sent[0]!.text)?.[1] ?? ''
    let confirmed = false
    let confirming: Promise<void> | null = null
    await test.owner.transaction(async (tx) => {
      // A link being issued: the member's row held while its address is checked, and the link stored.
      await tx.select().from(tables.teamMembers).where(eq(tables.teamMembers.id, bea.id)).for('share')
      await tx.insert(tables.teamLinks).values({ kind: 'password', key: 'issued-meanwhile', memberId: bea.id, expiresAt: new Date(Date.now() + 60_000) })
      confirming = confirmEmailChange(ctx(), { token: change }).then(() => void (confirmed = true))
      await new Promise(resolve => setTimeout(resolve, 150))
      expect(confirmed).toBe(false)
    })
    await confirming
    expect(confirmed).toBe(true)
    expect(await linksOf(bea.id)).toEqual([])
  })

  it('sets no password once the member became an AI account meanwhile, by link or by an admin (concurrency pass CP1)', async () => {
    await emailOn()
    const ann = await createTeamMember(system(), { email: 'ann@example.org', name: 'Ann', role: 'admin', password: 'een-lang-wachtwoord' })
    const asAnn = () => ctx({ id: ann.id, role: 'admin', name: 'Ann' })
    const bea = await createTeamMember(system(), { email: 'bea@example.org', name: 'Bea', role: 'editor', password: 'een-oud-wachtwoord' })
    await requestPasswordReset(ctx(), { email: 'bea@example.org' })
    const token = tokenIn(sent[0]!.text)
    await expect(resetPasswordWithLink(meanwhile(ctx(), () => updateTeamMember(asAnn(), bea.id, { role: 'ai' })), { token, newPassword: 'een-nieuw-wachtwoord' })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await passwordOf(bea.id)).toBe('')

    const cas = await createTeamMember(system(), { email: 'cas@example.org', name: 'Cas', role: 'editor', password: 'een-oud-wachtwoord' })
    await expect(changePassword(meanwhile(asAnn(), () => updateTeamMember(asAnn(), cas.id, { role: 'ai' })), undefined as unknown as TeamAuth, { memberId: cas.id, newPassword: 'een-gezet-wachtwoord' }, new Headers()))
      .rejects.toMatchObject({ code: 'VALIDATION', key: 'team.errors.aiNoPassword' })
    expect(await passwordOf(cas.id)).toBe('')
  })

  it('never tells whether an account exists, and sends nothing to unknown, inactive or AI team members', async () => {
    await emailOn()
    await createTeamMember(system(), { email: 'old@example.org', name: 'Old', role: 'editor', password: 'een-oud-wachtwoord' })
    await test.owner.update(tables.teamMembers).set({ active: false })
    await createTeamMember(system(), { email: 'bot@example.org', name: 'Bot', role: 'ai' })
    for (const email of ['nobody@example.org', 'old@example.org', 'bot@example.org']) expect(await requestPasswordReset(ctx(), { email })).toEqual({ ok: true })
    expect(sent).toEqual([])
  })

  it('refuses expired and made-up links', async () => {
    await emailOn()
    const bea = await createTeamMember(system(), { email: 'bea@example.org', name: 'Bea', role: 'editor', password: 'een-oud-wachtwoord' })
    await requestPasswordReset(ctx(), { email: 'bea@example.org' })
    await test.owner.update(tables.teamLinks).set({ expiresAt: new Date(Date.now() - 1000) })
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
    await test.owner.update(tables.teamMembers).set({ locale: 'nl' })
    expect(await sendInvitation(asAnn, cas.id)).toEqual({ ok: true })
    expect(sent[0]).toMatchObject({ to: ['cas@example.org'], subject: 'Je bent uitgenodigd voor het beheer van My site' })
    const [link] = await test.owner.select().from(tables.teamLinks)
    expect(link!.expiresAt.getTime() - Date.now()).toBeGreaterThan(6 * 24 * 60 * 60 * 1000)
    await resetPasswordWithLink(ctx(), { token: tokenIn(sent[0]!.text), newPassword: 'mijn-eerste-wachtwoord' })
    expect(await verifyPassword('mijn-eerste-wachtwoord', await passwordOf(cas.id))).toBe(true)

    await expect(sendInvitation(ctx({ id: cas.id, role: 'editor', name: 'Cas' }), admin.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const bot = await createTeamMember(system(), { email: 'bot@example.org', name: 'Bot', role: 'ai' })
    await expect(sendInvitation(asAnn, bot.id)).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('invites a new teamMember right away when asked (decision 16)', async () => {
    await expect(createTeamMember(system(), { email: 'eva@example.org', name: 'Eva', role: 'editor', invite: true })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await test.owner.$count(tables.teamMembers)).toBe(0) // nothing created without email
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
    const failing: ServiceContext = registerServicePortsFor(Object.create(system()), { mail: { send: async () => {
      throw new Error('Connection refused')
    } } })
    const eva = await createTeamMember(failing, { email: 'eva@example.org', name: 'Eva', role: 'editor', invite: true })
    expect(eva).toMatchObject({ email: 'eva@example.org', invitationSent: false })
    expect(await test.owner.$count(tables.teamMembers)).toBe(1)
    // Sent again from the list once email works.
    expect(await sendInvitation(system(), eva.id)).toEqual({ ok: true })
    expect(sent.at(-1)).toMatchObject({ to: ['eva@example.org'] })
  })

  it('lets teamMembers change their own name, and their email once the new address confirms it (decision 17)', async () => {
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

  it('sends the wording an admin edited, in each member\'s language, and the default in the other (decision 0013 point 23)', async () => {
    await emailOn()
    await test.owner.insert(tables.emailTemplates).values([
      { template: 'team.invite', language: 'nl', subject: 'Welkom, {name}', body: 'Kies je wachtwoord voor {siteName}: {link}' },
      { template: 'team.password-reset', language: 'nl', subject: 'Reset voor {name}', body: 'Nieuw wachtwoord: {link}' },
      { template: 'team.email-change', language: 'nl', subject: 'Bevestig {name}', body: 'Bevestig hier: {link}' },
      { template: 'team.email-change-notice', language: 'nl', subject: 'Let op, {name}', body: 'Je adres wordt {newEmail}.' }
    ])
    const dutch = await createTeamMember(system(), { email: 'bea@example.org', name: 'Bea', role: 'editor', password: 'een-oud-wachtwoord' })
    const english = await createTeamMember(system(), { email: 'cas@example.org', name: 'Cas', role: 'editor' })
    await test.owner.update(tables.teamMembers).set({ locale: 'nl' }).where(eq(tables.teamMembers.id, dutch.id))
    await test.owner.update(tables.teamMembers).set({ locale: 'en' }).where(eq(tables.teamMembers.id, english.id))

    await sendInvitation(system(), dutch.id)
    await sendInvitation(system(), english.id)
    await requestPasswordReset(ctx(), { email: 'bea@example.org' })
    await requestEmailChange(ctx({ id: dutch.id, role: 'editor', name: 'Bea' }), { email: 'bea.new@example.org', currentPassword: 'een-oud-wachtwoord' })
    expect(sent.map(message => message.subject)).toEqual(['Welkom, Bea', 'You are invited to the admin of My site', 'Reset voor Bea', 'Bevestig Bea', 'Let op, Bea'])
    expect(sent[0]!.text).toMatch(/^Kies je wachtwoord voor My site: https:\/\/admin\.example\.org\/reset-password\?token=[\w-]+$/)
    expect(sent[2]!.text).toMatch(/^Nieuw wachtwoord: https:\/\/admin\.example\.org\/reset-password\?token=[\w-]+$/)
    expect(sent[3]!.text).toMatch(/^Bevestig hier: https:\/\/admin\.example\.org\/confirm-email\?token=[\w-]+$/)
    expect(sent[4]!.text).toBe('Je adres wordt bea.new@example.org.')
  })

  it('does not let admins reset their own two-factor', async () => {
    const ann = await createTeamMember(system(), { email: 'ann@example.org', name: 'Ann', role: 'admin', password: 'een-oud-wachtwoord' })
    await expect(resetTwoFactor(ctx({ id: ann.id, role: 'admin', name: 'Ann' }), ann.id)).rejects.toMatchObject({ code: 'CONFLICT' })
  })
})

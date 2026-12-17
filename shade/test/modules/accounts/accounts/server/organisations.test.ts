import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { memoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { toAccountId, type AccountId } from '../../../../../kernel/identity/ids.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import type { EmailDriver } from '../../../../../modules/email/email/server/drivers/types.ts'
import { updateEmailSettings } from '../../../../../modules/email/email/server/email.ts'
import { deleteAccount, updateAccountSettings } from '../../../../../modules/accounts/accounts/server/accounts.ts'
import {
  changeMembership,
  createMyOrganisation,
  createOrganisation,
  deleteOrganisation,
  getOrganisation,
  inviteToOrganisation,
  listOrganisations,
  myOrganisation,
  myOrganisations,
  organisationKept,
  removeMember,
  renameOrganisation,
  withdrawInvite,
  type OrganisationActor
} from '../../../../../modules/accounts/accounts/server/organisations.ts'
import { erasePersonalData, findPersonalData } from '../../../../../features/privacy/server/privacy.ts'
import '../../../../../modules/business/codes/server/organisation-invites.ts'
import { useLink, viewLink } from '../../../../../modules/business/codes/server/links.ts'
import { insertAccounts } from '../../../../testing/accounts.ts'
import { testContext } from '../../../../testing/context.ts'

/*
 * Organisations (decision 0009) on Postgres: the team and accounts acting on them as far as their Membership goes,
 * invitations through core's signed link, and the rule that an organisation with members always has an owner, also when
 * the last owner's account goes.
 */

describe('organisations (decision 0009)', () => {
  let test: TestDatabase
  let sent: Parameters<EmailDriver['send']>[0][]
  let counters = memoryCoordination().counters

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    sent = []
    counters = memoryCoordination().counters
    for (const table of [tables.organisations, tables.accounts, tables.codes, tables.providerSettings, tables.settings, tables.auditLog]) await test.owner.delete(table)
    await test.owner.insert(tables.settings).values({ id: 1, values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'en', others: [] }, defaultSeo: { titleTemplate: '%s' } } })
    await updateEmailSettings(ctx(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: '' } })
    await updateAccountSettings(ctx(), { enabled: true })
  })

  const ctx = (role: 'admin' | 'editor' = 'admin'): ServiceContext => base({ id: SYSTEM_ACTOR_ID, role, name: 'CLI' }, 'admin')
  /** What an account route hands the services: no actor, the signed-in account named apart. */
  const site = (): ServiceContext => base(null, 'api')
  const base = (actor: ServiceContext['actor'], via: ServiceContext['via']): ServiceContext => testContext(test.db, {
    vault: createVault('a-test-secret-that-is-long-enough-to-use', 'shade:plugin-settings'),
    apiUrl: 'https://api.example.org',
    counters,
    actor,
    via,
    mail: { send: async message => void sent.push(message) }
  })
  const TEAM: OrganisationActor = { team: true }

  const account = async (email: string, options: { confirmed?: boolean, createdAt?: Date } = {}) => {
    const [row] = await insertAccounts(test.db, [{ email, name: email.split('@')[0]!, confirmed: options.confirmed ?? true, ...(options.createdAt ? { createdAt: options.createdAt } : {}) }])
    return { id: toAccountId(row!.id)!, email: row!.email }
  }
  const as = (who: { id: AccountId }): OrganisationActor => ({ account: who.id })
  /** The token of the latest invitation email's link. */
  const lastLink = () => {
    const url = new URL(sent.at(-1)!.text.match(/https:\/\/\S+/)![0])
    return { owner: url.searchParams.get('owner')!, purpose: url.searchParams.get('purpose')!, token: url.searchParams.get('token')! }
  }
  /** Members of an organisation as `rank:email`, in the order the screen shows them. */
  const members = async (id: string) => (await getOrganisation(ctx(), id)).members.map(member => `${member.rank}:${member.email}`)
  /** An organisation of the team's with an owner and, in this order, the members given. */
  async function organisationWith(owner: { id: AccountId, email: string }, others: [{ id: AccountId, email: string }, 'manager' | 'member'][] = []) {
    const made = await createOrganisation(ctx(), { name: 'Voorbeeld Holding', owner: owner.email })
    for (const [who, rank] of others) {
      await test.owner.insert(tables.organisationMembers).values({ organisationId: made.id as never, accountId: who.id, rank })
    }
    return made.id
  }

  it('lets the team start one, naming its owner: at once for a confirmed account, else an invitation as owner', async () => {
    await expect(listOrganisations(ctx('editor'), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(createOrganisation(ctx('editor'), { name: 'X', owner: 'ann@example.org' })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    const ann = await account('ann@example.org')
    const first = await createOrganisation(ctx(), { name: 'Voorbeeld Holding', owner: 'Ann@Example.org' })
    expect(first.members).toMatchObject([{ accountId: ann.id, rank: 'owner', email: 'ann@example.org' }])
    expect(sent).toEqual([])

    const second = await createOrganisation(ctx(), { name: 'Voorbeeld Club', owner: 'bob@example.org' })
    expect(second.members).toEqual([])
    expect(second.invites).toMatchObject([{ email: 'bob@example.org', rank: 'owner', expired: false }])
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: ['bob@example.org'], subject: 'You are invited to join Voorbeeld Club at Voorbeeld' })

    expect((await listOrganisations(ctx(), { search: 'club' })).items).toMatchObject([{ name: 'Voorbeeld Club', members: 0 }])
  })

  it('pages one organisation\u2019s members and invitations (RS5i: the view no longer returns every one)', async () => {
    const ann = await account('ann@example.org')
    const bea = await account('bea@example.org')
    const cas = await account('cas@example.org')
    const id = await organisationWith(ann, [[bea, 'manager'], [cas, 'member']])
    // The first page holds them all and says so; a smaller page leaves the rest for the next.
    const all = await getOrganisation(ctx(), id, { membersPerPage: 100 })
    expect(all.membersTotal).toBe(3)
    expect(all.members).toHaveLength(3)
    const first = await getOrganisation(ctx(), id, { membersPerPage: 2, membersPage: 1 })
    expect(first.members.map(member => member.email)).toEqual(['ann@example.org', 'bea@example.org'])
    expect(first.membersTotal).toBe(3)
    const second = await getOrganisation(ctx(), id, { membersPerPage: 2, membersPage: 2 })
    expect(second.members.map(member => member.email)).toEqual(['cas@example.org'])
    expect(second.membersTotal).toBe(3)
    // Invitations page the same way.
    await createOrganisation(ctx(), { name: 'Voorbeeld Club', owner: 'bob@example.org' })
    const club = (await listOrganisations(ctx(), { search: 'club' })).items[0]!
    const invites = await getOrganisation(ctx(), club.id, { invitesPerPage: 1 })
    expect(invites.invites).toHaveLength(1)
    expect(invites.invitesTotal).toBe(1)
  })

  it('lets accounts start their own only where the team allows it, as owner, 5 a day', async () => {
    const ann = await account('ann@example.org')
    await expect(createMyOrganisation(site(), null, { name: 'X' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(createMyOrganisation(site(), ann, { name: 'X' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await updateAccountSettings(ctx(), { createOrganisations: true })
    const made = await createMyOrganisation(site(), ann, { name: 'Ann BV' })
    expect(made).toMatchObject({ name: 'Ann BV', rank: 'owner', members: [{ accountId: ann.id, rank: 'owner' }] })
    for (let i = 0; i < 4; i++) await createMyOrganisation(site(), ann, { name: `Ann ${i}` })
    await expect(createMyOrganisation(site(), ann, { name: 'One too many' })).rejects.toMatchObject({ code: 'RATE_LIMITED' })
    expect(await myOrganisations(site(), ann)).toHaveLength(5)
  })

  it('holds each Membership to what it may do (decision 0009 point 23)', async () => {
    const [owner, manager, member, outsider] = [await account('o@example.org'), await account('m@example.org'), await account('p@example.org'), await account('x@example.org')]
    const id = await organisationWith(owner, [[manager, 'manager'], [member, 'member']])

    // Someone outside learns nothing, not even that it exists.
    await expect(myOrganisation(site(), outsider, id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(inviteToOrganisation(site(), as(outsider), id, { email: 'new@example.org' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // A member belongs: no emails, no invitations, no changes.
    const seen = await myOrganisation(site(), member, id)
    expect(seen.rank).toBe('member')
    expect(seen.members.every(one => one.email === null)).toBe(true)
    await expect(inviteToOrganisation(site(), as(member), id, { email: 'new@example.org' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(removeMember(site(), as(member), id, manager.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(renameOrganisation(site(), as(member), id, { name: 'Mine' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // A manager invites and removes members, and nothing above that.
    await inviteToOrganisation(site(), as(manager), id, { email: 'new@example.org' })
    await expect(inviteToOrganisation(site(), as(manager), id, { email: 'boss@example.org', rank: 'manager' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(changeMembership(site(), as(manager), id, member.id, { rank: 'manager' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(removeMember(site(), as(manager), id, owner.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(deleteOrganisation(site(), as(manager), id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await removeMember(site(), as(manager), id, member.id)
    expect(await members(id)).toEqual(['owner:o@example.org', 'manager:m@example.org'])
    // An owner does everything, but the organisation keeps an owner.
    await expect(removeMember(site(), as(owner), id, owner.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(changeMembership(site(), as(owner), id, owner.id, { rank: 'member' })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(changeMembership(ctx(), TEAM, id, owner.id, { rank: 'member' })).rejects.toMatchObject({ code: 'CONFLICT' })
    await changeMembership(site(), as(owner), id, manager.id, { rank: 'owner' })
    await removeMember(site(), as(owner), id, owner.id)
    expect(await members(id)).toEqual(['owner:m@example.org'])
    await expect(inviteToOrganisation(site(), as(manager), id, { email: 'm@example.org' })).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('invites by a link that works 7 days for the account with that address, confirmed', async () => {
    const owner = await account('o@example.org')
    const id = await organisationWith(owner)
    await inviteToOrganisation(site(), as(owner), id, { email: 'Bea@Example.org', rank: 'manager' })
    expect(sent.at(-1)).toMatchObject({ to: ['bea@example.org'] })
    const link = lastLink()
    expect(link).toMatchObject({ owner: 'core', purpose: 'organisation-invite' })
    expect(await viewLink(site(), link)).toMatchObject({ status: 'open', title: 'Join Voorbeeld Holding', action: { button: 'Accept the invitation' } })

    // Without an account with the address nothing changes, and the link still works.
    expect(await useLink(site(), link)).toMatchObject({ status: 'open', title: 'First an account with bea@example.org' })
    const bea = await account('bea@example.org', { confirmed: false })
    expect(await useLink(site(), link)).toMatchObject({ status: 'open', title: 'First an account with bea@example.org' })
    await test.owner.update(tables.accountLogins).set({ emailVerified: true }).where(eq(tables.accountLogins.id, bea.id))
    expect(await useLink(site(), link)).toMatchObject({ status: 'closed', title: 'You joined Voorbeeld Holding' })
    expect(await members(id)).toEqual(['owner:o@example.org', 'manager:bea@example.org'])
    expect((await getOrganisation(ctx(), id)).invites).toEqual([])
    expect(await useLink(site(), link)).toMatchObject({ status: 'invalid' })
  })

  it('stops an invitation\'s link once it is withdrawn, replaced or past its 7 days', async () => {
    const owner = await account('o@example.org')
    await account('bea@example.org')
    const id = await organisationWith(owner)
    await inviteToOrganisation(ctx(), TEAM, id, { email: 'bea@example.org' })
    const first = lastLink()
    await inviteToOrganisation(ctx(), TEAM, id, { email: 'bea@example.org' })
    const second = lastLink()
    expect(await viewLink(site(), first)).toMatchObject({ status: 'invalid' })
    const [invite] = (await getOrganisation(ctx(), id)).invites
    await withdrawInvite(site(), as(owner), id, invite!.id)
    expect(await useLink(site(), second)).toMatchObject({ status: 'invalid' })

    await inviteToOrganisation(ctx(), TEAM, id, { email: 'bea@example.org' })
    const third = lastLink()
    await test.owner.update(tables.organisationInvites).set({ expiresAt: new Date(Date.now() - 1000) })
    expect((await getOrganisation(ctx(), id)).invites).toMatchObject([{ expired: true }])
    expect(await useLink(site(), third)).toMatchObject({ status: 'invalid' })
  })

  it('limits invitations per organisation and per inviter', async () => {
    const owner = await account('o@example.org')
    const id = await organisationWith(owner)
    for (let i = 0; i < 10; i++) await inviteToOrganisation(site(), as(owner), id, { email: `p${i}@example.org` })
    await expect(inviteToOrganisation(site(), as(owner), id, { email: 'p10@example.org' })).rejects.toMatchObject({ code: 'RATE_LIMITED' })
  })

  it('makes the next in rank owner when the last owner\'s account goes, and deletes one left with nobody', async () => {
    const day = (n: number) => new Date(Date.UTC(2026, 0, n))
    const owner = await account('o@example.org')
    const early = await account('early@example.org')
    const later = await account('later@example.org')
    const id = await organisationWith(owner, [[early, 'member'], [later, 'manager']])
    await test.owner.update(tables.organisationMembers).set({ createdAt: day(1) }).where(eq(tables.organisationMembers.accountId, early.id))
    await test.owner.update(tables.organisationMembers).set({ createdAt: day(5) }).where(eq(tables.organisationMembers.accountId, later.id))

    // The admin deletes the owner: the longest-standing manager takes over, though a member joined earlier.
    await deleteAccount(ctx(), owner.id)
    expect(await members(id)).toEqual(['owner:later@example.org', 'member:early@example.org'])
    // The person asks to be erased: with no manager left, the longest-standing member takes over.
    await erasePersonalData(ctx(), { email: 'later@example.org' })
    expect(await members(id)).toEqual(['owner:early@example.org'])
    // The last one goes: so does the organisation.
    await deleteAccount(ctx(), early.id)
    await expect(getOrganisation(ctx(), id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('finds a person\'s memberships and invitations with their personal data', async () => {
    const owner = await account('o@example.org')
    const id = await organisationWith(owner)
    await inviteToOrganisation(ctx(), TEAM, id, { email: 'bea@example.org' })
    const found = await findPersonalData(ctx(), { email: 'o@example.org' })
    expect(found.kinds.find(kind => kind.key === 'organisation-memberships')?.records).toMatchObject([{ organisation: 'Voorbeeld Holding', rank: 'owner' }])
    const invited = await findPersonalData(ctx(), { email: 'bea@example.org' })
    expect(invited.kinds.find(kind => kind.key === 'organisation-invites')?.records).toMatchObject([{ organisation: 'Voorbeeld Holding', rank: 'member' }])
    await erasePersonalData(ctx(), { email: 'bea@example.org' })
    expect((await getOrganisation(ctx(), id)).invites).toEqual([])
  })

  it('deletes an organisation for good, after saying what goes: the team or an owner', async () => {
    const owner = await account('o@example.org')
    const member = await account('p@example.org')
    const id = await organisationWith(owner, [[member, 'member']])
    expect((await organisationKept(site(), as(owner), id)).kinds).toEqual([
      { key: 'members', label: 'accounts.organisations.kept.members', count: 2 },
      { key: 'invites', label: 'accounts.organisations.kept.invites', count: 0 }
    ])
    await expect(organisationKept(site(), as(member), id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await deleteOrganisation(ctx(), TEAM, id)
    expect(await myOrganisations(site(), member)).toEqual([])
    const [entry] = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.summary, 'Deleted an organisation'))
    expect(entry).toMatchObject({ action: 'accounts.organisations', targetType: 'organisation', targetId: id })
  })
})

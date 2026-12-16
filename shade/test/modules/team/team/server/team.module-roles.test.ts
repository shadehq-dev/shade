import { isNull } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import * as tables from '../../../../../exports/tables-all.ts'
// Through the entry that loads every feature's manifest part first, as the API does.
import { loadModules } from '../../../../../exports/installed-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import type { ShadeModule } from '../../../../../kernel/modules/define.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import type { EmailDriver } from '../../../../../modules/email/email/server/drivers/types.ts'
import { updateEmailSettings } from '../../../../../modules/email/email/server/email.ts'
import { sendInvitation } from '../../../../../modules/team/team/server/password-links.ts'
import { createCustomRole, listGivableRoles, loadCustomRoles, syncModuleRoles } from '../../../../../modules/team/team/server/roles.ts'
import { changePassword, createTeamMember, deleteTeamMember, listTeamMembers, resetTwoFactor, updateTeamMember } from '../../../../../modules/team/team/server/team.ts'
import type { TeamAuth } from '../../../../../modules/team/team/server/auth-loader.ts'
import type { Actor } from '../../../../../modules/team/team/shared/auth.ts'
import { testContext } from '../../../../testing/context.ts'

/*
 * Module roles: a holder of a module role with `team.roles.give` (decision 0010 point 3, was `manages`) manages the members of those roles on the Team screen, and
 * nobody else, in core's team services, whatever the request says.
 */

const vault = createVault('a-test-secret-that-is-long-enough-to-use')
const unusedDb = {} as never

const shop = (name: string): ShadeModule => ({
  name,
  version: '1.0.0',
  description: 'Test shop',
  permissions: {
    actions: { [`${name}.orders.read`]: [], [`${name}.stock.manage`]: [] } as never,
    roles: {
      manager: { label: 'Manager', required: [`${name}.orders.read`, { action: 'team.roles.give', roles: ['manager', 'clerk'] }] },
      clerk: { label: 'Clerk', required: [`${name}.stock.manage`] },
      // Managed by nobody but admins.
      auditor: { label: 'Auditor', required: [`${name}.orders.read`] }
    } as never
  }
})

describe('managing a plugin\'s team members', () => {
  let test: TestDatabase
  let sent: Parameters<EmailDriver['send']>[0][]

  beforeAll(async () => {
    test = await createTestDatabase()
    const loaded = await loadModules([shop('my-shop'), shop('other-shop')], { db: unusedDb, migrate: false })
    await syncModuleRoles(test, loaded.plugins)
  })
  afterAll(async () => {
    await loadModules([], { db: unusedDb, migrate: false })
    resetPermissions()
    await test.drop()
  })
  beforeEach(async () => {
    sent = []
    for (const table of [tables.teamVerifications, tables.teamSessions, tables.teamCredentials, tables.providerSettings, tables.auditLog, tables.teamMembers]) await test.owner.delete(table)
    await test.owner.delete(tables.teamRoles).where(isNull(tables.teamRoles.module))
    await loadCustomRoles(test)
  })
  afterEach(() => {
    sent = []
  })

  const ctx = (actor: ServiceContext['actor']): ServiceContext => testContext(test.db, {
    actor,
    vault,
    adminUrl: 'https://admin.example.org',
    mail: { send: async message => void sent.push(message) }
  })
  const admin = () => ctx({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const emailOn = () => updateEmailSettings(admin(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: '' } })
  const member = (email: string, customRole: string | null, role: 'editor' | 'admin' | 'ai' = 'editor') =>
    createTeamMember(admin(), { email, name: email.split('@')[0]!, role, ...(customRole ? { customRole } : {}) })
  /** Mia, the shop's manager, as she signs in. */
  async function manager(): Promise<{ actor: Actor, as: ServiceContext }> {
    const mia = await member('mia@example.test', 'my-shop.manager')
    const actor: Actor = { id: mia.id, role: 'editor', name: 'Mia', customRole: 'my-shop.manager' }
    return { actor, as: ctx(actor) }
  }

  it('lists only the members of the roles it manages', async () => {
    const { as } = await manager()
    await member('carl@example.test', 'my-shop.clerk')
    await member('ann@example.test', null, 'admin')
    await member('eva@example.test', null)
    await member('ode@example.test', 'my-shop.auditor')
    await member('olga@example.test', 'other-shop.clerk')
    expect((await listTeamMembers(as, {})).items.map(item => item.email)).toEqual(['carl@example.test', 'mia@example.test'])
    expect((await listTeamMembers(as, { role: 'admin' })).items).toEqual([])
    expect((await listTeamMembers(as, { search: 'ann' })).items).toEqual([])
    // A plain editor and a role that manages nothing see no one.
    await expect(listTeamMembers(ctx({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'E' }), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listTeamMembers(ctx({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'C', customRole: 'my-shop.clerk' }), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Its own token never acts for it here.
    await expect(listTeamMembers(ctx({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Mia', customRole: 'my-shop.manager', token: { kind: 'automation', actions: ['my-shop.orders.read'] } }), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('invites a member into a role it manages, with the same invitation as an admin\'s, audited with the plugin', async () => {
    await emailOn()
    const { as } = await manager()
    const carl = await createTeamMember(as, { email: 'carl@example.test', name: 'Carl', role: 'editor', customRole: 'my-shop.clerk', invite: true })
    expect(carl).toMatchObject({ role: 'editor', customRole: { key: 'my-shop.clerk' } })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toContain('https://admin.example.org/reset-password?token=')
    expect(await sendInvitation(as, carl.id)).toEqual({ ok: true })
    const entries = (await listAudit(admin(), { action: 'team.manage' })).items.filter(item => item.targetId === carl.id)
    expect(entries.map(item => item.meta)).toEqual(expect.arrayContaining([expect.objectContaining({ plugin: 'my-shop' })]))
    expect(entries.every(item => item.actorName === 'Mia')).toBe(true)
  })

  it('moves a member between the roles it manages, deactivates and removes them', async () => {
    const { as } = await manager()
    const carl = await member('carl@example.test', 'my-shop.clerk')
    expect((await updateTeamMember(as, carl.id, { customRole: 'my-shop.manager' })).customRole?.key).toBe('my-shop.manager')
    expect((await updateTeamMember(as, carl.id, { active: false })).active).toBe(false)
    expect((await updateTeamMember(as, carl.id, { active: true })).active).toBe(true)
    await deleteTeamMember(as, carl.id)
    expect((await test.owner.select().from(tables.teamMembers)).map(row => row.email)).toEqual(['mia@example.test'])
  })

  it('refuses giving a role outside the list: core\'s roles, an admin\'s role, another plugin\'s, none', async () => {
    await createCustomRole(admin(), { key: 'office', name: 'Office', description: '', grants: [] })
    await loadCustomRoles(test)
    const { as } = await manager()
    const carl = await member('carl@example.test', 'my-shop.clerk')
    const refusals: [string, Parameters<typeof updateTeamMember>[2]][] = [
      ['admin', { role: 'admin' }],
      ['ai', { role: 'ai' }],
      ['editor defaults', { customRole: null }],
      ['an admin\'s role', { customRole: 'office' }],
      ['a role it does not manage', { customRole: 'my-shop.auditor' }],
      ['another plugin\'s role', { customRole: 'other-shop.clerk' }],
      ['another plugin\'s managing role', { customRole: 'other-shop.manager' }],
      ['the email', { email: 'evil@example.test' }],
      ['the name', { name: 'Someone else' }]
    ]
    for (const [what, change] of refusals) await expect(updateTeamMember(as, carl.id, change), what).rejects.toMatchObject({ code: 'FORBIDDEN' })
    for (const [what, input] of [
      ['an admin', { role: 'admin' as const }],
      ['an AI account', { role: 'ai' as const }],
      ['an editor with the defaults', { role: 'editor' as const }],
      ['an admin\'s role', { role: 'editor' as const, customRole: 'office' }],
      ['another plugin\'s role', { role: 'editor' as const, customRole: 'other-shop.clerk' }],
      ['a role it does not manage', { role: 'editor' as const, customRole: 'my-shop.auditor' }]
    ] as const) {
      await expect(createTeamMember(as, { email: 'new@example.test', name: 'New', ...input }), what).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    // Setting a password stays with admins: the member chooses it through the invitation.
    await expect(createTeamMember(as, { email: 'new@example.test', name: 'New', role: 'editor', customRole: 'my-shop.clerk', password: 'a-long-enough-password' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await test.owner.select().from(tables.teamMembers)).map(row => row.email).sort()).toEqual(['carl@example.test', 'mia@example.test'])
  })

  it('refuses touching a member outside the list, whatever the request', async () => {
    const { as } = await manager()
    const others = [
      await member('ann@example.test', null, 'admin'),
      await member('eva@example.test', null),
      await member('ode@example.test', 'my-shop.auditor'),
      await member('olga@example.test', 'other-shop.clerk'),
      await member('bot@example.test', null, 'ai')
    ]
    await emailOn()
    for (const other of others) {
      await expect(updateTeamMember(as, other.id, { customRole: 'my-shop.clerk' }), other.email).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(updateTeamMember(as, other.id, { active: false }), other.email).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(deleteTeamMember(as, other.id), other.email).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(sendInvitation(as, other.id), other.email).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(resetTwoFactor(as, other.id), other.email).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(changePassword(as, {} as TeamAuth, { newPassword: 'a-long-enough-password', memberId: other.id }, new Headers()), other.email).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    // An unknown member answers as one outside the list: nothing tells them apart.
    await expect(deleteTeamMember(as, '00000000-0000-4000-8000-000000000001')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await test.owner.select().from(tables.teamMembers)).filter(row => row.active)).toHaveLength(6)
  })

  it('answers an unknown or malformed id as one outside the list, lets the form send back what it read, and audits with the plugin', async () => {
    const { as } = await manager()
    const carl = await member('carl@example.test', 'my-shop.clerk')
    for (const id of ['not-a-uuid', '00000000-0000-4000-8000-000000000001']) {
      await expect(updateTeamMember(as, id, { active: false }), id).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    // The address and name as they are count as no change to them.
    expect(await updateTeamMember(as, carl.id, { email: carl.email, name: carl.name, active: false })).toMatchObject({ email: carl.email, name: carl.name, active: false })
    const entries = (await listAudit(admin(), { action: 'team.manage' })).items.filter(item => item.targetId === carl.id && item.summary.startsWith('Updated'))
    expect(entries.map(item => item.meta)).toEqual([{ changes: { active: { from: true, to: false } }, plugin: 'my-shop' }])
  })

  it('never changes its own role, nor makes a role-less editor of a managed one', async () => {
    const { actor, as } = await manager()
    await expect(updateTeamMember(as, actor.id, { customRole: 'my-shop.clerk' })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(deleteTeamMember(as, actor.id)).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('offers only the roles it manages to give; an admin every custom role', async () => {
    const { as } = await manager()
    expect((await listGivableRoles(as)).map(role => role.key)).toEqual(['my-shop.clerk', 'my-shop.manager'])
    expect((await listGivableRoles(admin())).map(role => role.key)).toContain('other-shop.auditor')
    await expect(listGivableRoles(ctx({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'E' }))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})

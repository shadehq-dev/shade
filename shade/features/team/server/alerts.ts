import { eq, sql, inArray } from 'drizzle-orm'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import { audited, burst, FAILED_SIGN_IN_BURST, registerAlertRule, setTeamPeople } from '../../errors/server/index.ts'
import { activeAdmins, teamMembersOf } from './directory.ts'
import { registerAddressWatcher } from '../../email/server/index.ts'

// The alert rules about the team (decision 0019; review foundation 9): read from the team's audit entries.

registerAlertRule('failed-sign-ins', burst('team.login-failed', FAILED_SIGN_IN_BURST,
  (total, accounts) => `${total} failed sign-ins in the last 15 minutes, for ${accounts} ${accounts === 1 ? 'account' : 'accounts'}`,
  { lowerMeta: 'email' }))

registerAlertRule('new-token', audited({ all: [{ action: 'tokens.manage' }, { summaryStartsWith: 'Created ' }] }))

// A custom role created or changed; a team member created as an admin, whose role or custom role changed, or an admin
// made active again (the admins are asked first: the audit log knows ids only).
registerAlertRule('admins', audited(async db => ({
  any: [
    { action: ['roles.create', 'roles.update'] },
    {
      all: [{ action: 'team.manage' }, {
        any: [
          { meta: ['role'], equals: 'admin' },
          { meta: ['changes', 'role'], present: true },
          { meta: ['changes', 'customRole'], present: true },
          { all: [{ meta: ['changes', 'active', 'to'], equals: true }, { targetIdIn: (await db.select({ id: teamMembers.id }).from(teamMembers).where(eq(teamMembers.role, 'admin'))).map(row => row.id) }] }
        ]
      }]
    }
  ]
})))

// What errors asks of the team (it cannot use the team itself: the team uses errors).
setTeamPeople({
  namesAndRoles: async (db, ids) => new Map([...await teamMembersOf(db, ids)].map(([id, member]) => [id, { name: member.name, role: member.role }])),
  adminEmails: async db => (await activeAdmins(db)).map(admin => admin.email),
  accountIdOf: async (db, email) => (await db.select({ id: teamMembers.id }).from(teamMembers).where(eq(sql`lower(${teamMembers.email})`, email)))[0]?.id ?? null
})

// The team's own addresses (decision 0010 point 29.3): when one is blocked, the email-suppressed alert names the member.
registerAddressWatcher('team', async (db, addresses) => (await db.select({ email: teamMembers.email, name: teamMembers.name }).from(teamMembers)
  .where(inArray(sql`lower(${teamMembers.email})`, [...addresses])))
  .map(member => ({ address: member.email.toLowerCase(), label: `the team member ${member.name}` })))

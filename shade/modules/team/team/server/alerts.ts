import { eq, sql, inArray } from 'drizzle-orm'
import { teamMembers } from './identity.sql.ts'
import { accountIds, audited, burst, FAILED_SIGN_IN_BURST, line, permissionRefusalSurges, registerAlertRule, setTeamPeople } from '../../../errors/errors/server/index.ts'
import { activeAdmins, teamMembersOf } from './directory.ts'
import { registerAddressWatcher } from '../../../../modules/email/email/server/index.ts'
import { own } from './data.ts'

// The alert rules about the team (decision 0018; review foundation 9): read from the team's audit entries.

registerAlertRule({
  name: 'failed-sign-ins',
  mode: 'checked',
  title: { en: 'Many failed sign-ins', nl: 'Veel mislukte aanmeldingen' },
  help: {
    en: 'Ten or more failed sign-ins within 15 minutes, for any accounts.',
    nl: 'Tien of meer mislukte aanmeldingen binnen 15 minuten, voor welke accounts ook.'
  },
  check: burst('team.login-failed', FAILED_SIGN_IN_BURST,
    (total, accounts) => `${total} failed sign-ins in the last 15 minutes, for ${accounts} ${accounts === 1 ? 'account' : 'accounts'}`,
    { lowerMeta: 'email' })
})

registerAlertRule({
  name: 'new-token',
  mode: 'checked',
  title: { en: 'A new API token', nl: 'Een nieuw API-token' },
  help: {
    en: 'Someone created an API token.',
    nl: 'Iemand heeft een API-token gemaakt.'
  },
  check: audited({ all: [{ action: 'tokens.manage' }, { summaryStartsWith: 'Created ' }] })
})

// A custom role created or changed; a team member created as an admin, whose role or custom role changed, or an admin
// made active again (the admins are asked first: the audit log knows ids only).
registerAlertRule({
  name: 'admins',
  mode: 'checked',
  title: { en: 'A new admin or a role change', nl: 'Een nieuwe beheerder of een rolwijziging' },
  help: {
    en: 'Someone was made an admin or an admin again, someone\'s role changed, or a custom role was created or changed.',
    nl: 'Iemand is (weer) beheerder gemaakt, iemands rol is gewijzigd, of een eigen rol is gemaakt of gewijzigd.'
  },
  check: own(audited(async db => ({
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
})

/** Permission refusals by one account within an hour that make a surge. */
export const REFUSAL_SURGE = 20

// The refusals of the team's own actions (`assertCan`), counted per account and hour by errors.
registerAlertRule({
  name: 'permission-refusals',
  mode: 'checked',
  title: { en: 'Many refused actions by one account', nl: 'Veel geweigerde acties door één account' },
  help: {
    en: 'One account was refused 20 or more actions within an hour.',
    nl: 'Eén account kreeg binnen een uur 20 of meer acties geweigerd.'
  },
  check: own(async (db, since, now) => {
    const rows = await permissionRefusalSurges({ db }, since, now, REFUSAL_SURGE)
    if (!rows.length) return null
    const people = await teamMembersOf({ db }, rows.map(row => row.actorId))
    return {
      count: rows.length,
      items: rows.map((row) => {
        const who = people.get(row.actorId)
        return line(`${row.count} refused actions this hour by ${who ? `${who.name} (${who.role})` : 'an account that no longer exists'}, the last one ${row.lastAction}`)
      }),
      actorIds: accountIds(rows.map(row => row.actorId))
    }
  })
})

// What errors asks of the team (it cannot use the team itself: the team uses errors).
setTeamPeople({
  adminEmails: own(async db => (await activeAdmins({ db })).map(admin => admin.email)),
  accountIdOf: own(async (db, email) => (await db.select({ id: teamMembers.id }).from(teamMembers).where(eq(sql`lower(${teamMembers.email})`, email)))[0]?.id ?? null)
})

// The team's own addresses (decision 0013 point 22.3): when one is blocked, the email-suppressed alert names the member.
registerAddressWatcher('team', own(async (db, addresses) => (await db.select({ email: teamMembers.email, name: teamMembers.name }).from(teamMembers)
  .where(inArray(sql`lower(${teamMembers.email})`, [...addresses])))
  .map(member => ({ address: member.email.toLowerCase(), label: `the team member ${member.name}` }))))

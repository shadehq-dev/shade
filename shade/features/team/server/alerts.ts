import { and, eq, inArray, like, or, sql } from 'drizzle-orm'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import { auditLog } from '../../audit/server/index.ts'
import { audited, burst, FAILED_SIGN_IN_BURST, registerAlertRule } from '../../errors/server/index.ts'

// The alert rules about the team (decision 0019; review foundation 9): read from the team's audit entries.

registerAlertRule('failed-sign-ins', burst('team.login-failed', FAILED_SIGN_IN_BURST,
  (total, accounts) => `${total} failed sign-ins in the last 15 minutes, for ${accounts} ${accounts === 1 ? 'account' : 'accounts'}`,
  sql`lower(${auditLog.meta}->>'email')`))

registerAlertRule('new-token', audited(and(eq(auditLog.action, 'tokens.manage'), like(auditLog.summary, 'Created %'))!))

// A custom role created or changed; a team member created as an admin, whose role or custom role changed, or an admin
// made active again.
registerAlertRule('admins', audited(or(
  inArray(auditLog.action, ['roles.create', 'roles.update']),
  and(eq(auditLog.action, 'team.manage'), or(
    sql`${auditLog.meta}->>'role' = 'admin'`,
    sql`${auditLog.meta}->'changes'->'role' is not null`,
    sql`${auditLog.meta}->'changes'->'customRole' is not null`,
    sql`(${auditLog.meta}->'changes'->'active'->>'to' = 'true' and exists (select 1 from ${teamMembers} where ${teamMembers.id}::text = ${auditLog.targetId} and ${teamMembers.role} = 'admin'))`
  ))
)!))

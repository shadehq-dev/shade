import { and, eq, sql } from 'drizzle-orm'
import { auditLog } from '../../audit/server/index.ts'
import { audited, registerAlertRule } from '../../errors/server/index.ts'

// The alert rule about user roles (decision 0019; review foundation 9): read from the users' audit entries.

// A user given a role that lets its members give roles (decision 0011), as an admin role change is above.
registerAlertRule('user-roles', audited(and(
  eq(auditLog.action, 'users.roles'),
  sql`${auditLog.meta}->>'change' = 'give'`,
  sql`(${auditLog.meta}->>'canGive')::boolean is true`
)!))

import { inArray } from 'drizzle-orm'
import { auditLog } from '../../audit/server/index.ts'
import { audited, registerAlertRule } from '../../errors/server/index.ts'

// The alert rule about services (decisions 0019, 0024): approving one gives it a token of its own, revoking takes it.
registerAlertRule('services', audited(inArray(auditLog.action, ['services.approve', 'services.revoke'])))

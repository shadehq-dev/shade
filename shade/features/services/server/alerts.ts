import { inArray } from 'drizzle-orm'
import { auditLog } from '../../audit/server'
import { audited, registerAlertRule } from '../../errors/server'

// The alert rule about services (decisions 0019, 0024): approving one gives it a token of its own, revoking takes it.
registerAlertRule('services', audited(inArray(auditLog.action, ['services.approve', 'services.revoke'])))

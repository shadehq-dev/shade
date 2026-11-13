import { audited, registerAlertRule } from '../../errors/server/index.ts'

// The alert rule about services (decisions 0019, 0002 point 14): approving one gives it a token of its own, revoking takes it.
registerAlertRule('services', audited({ action: ['services.approve', 'services.revoke'] }))

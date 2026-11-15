import { audited, registerAlertRule } from '../../errors/server/index.ts'

// The alert rule about programs (decisions 0019, 0002 point 14): approving one gives it a token of its own, revoking takes it.
registerAlertRule('programs', audited({ action: ['programs.approve', 'programs.revoke'] }))

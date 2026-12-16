// The errors part's front door for other parts' server code (decision 0003): the error log and security alerts
// (decision 0018).
// The kernel's fault boundary counts each part's errors and raises its alert through the ports this sets.
import './module-health.ts'

export { permissionRefusalSurges, moduleErrorCount, moduleRefusalSurges, recordError, recordPermissionRefusal } from './errors.ts'
export { accountIds, audited, burst, FAILED_SIGN_IN_BURST, line, raiseAlert, registerAlertRule } from './alerts.ts'
export { scrub } from './fingerprint.ts'
export { lastWorkerHeartbeat, WORKER_MISSING_AFTER_MS } from './background.ts'
export { setTeamPeople } from './team-people.ts'
export { listFailedEventDeliveries, resendFailedEventDelivery } from './deliveries.ts'

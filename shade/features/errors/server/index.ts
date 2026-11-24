// The errors part's front door for other parts' server code (decision 0004): the error log and security alerts
// (decision 0019).
export { featureErrorHours, permissionRefusalSurges, pluginErrorCount, pluginRefusalSurges, recordError, recordPermissionRefusal, type ErrorReport, type PermissionRefusal } from './errors.ts'
export { accountIds, alertRuleNames, audited, burst, FAILED_SIGN_IN_BURST, line, raiseAlert, registerAlertRule, type AlertCheck, type AlertFinding, type AlertRuleRegistration } from './alerts.ts'
export { scrub } from './fingerprint.ts'
export { lastWorkerHeartbeat, WORKER_MISSING_AFTER_MS, type Heartbeat } from './background.ts'
export { setTeamPeople, type TeamPeople } from './team-people.ts'

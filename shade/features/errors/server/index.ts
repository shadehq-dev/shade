// The errors part's front door for other parts' server code (decision 0004): the error log and security alerts
// (decision 0019).
export { countPermissionRefusal, countPluginRefusal, pluginErrorCount, recordError, type ErrorReport } from './errors.ts'
export { audited, burst, FAILED_SIGN_IN_BURST, raiseAlert, registerAlertRule, type AlertCheck, type AlertFinding } from './alerts.ts'
export { scrub } from './fingerprint.ts'
export { setTeamPeople, type TeamPeople } from './team-people.ts'
export { errorLog, errorLogHours, permissionRefusals, pluginRefusals, securityAlerts } from './errors.sql.ts'

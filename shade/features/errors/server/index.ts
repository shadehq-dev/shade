// The errors part's front door for other parts' server code (decision 0004): the error log and security alerts
// (decision 0019).
export { countPermissionRefusal, countPluginRefusal, recordError, type ErrorReport } from './errors'
export { scrub } from './fingerprint'
export { errorLog, errorLogHours, permissionRefusals, pluginRefusals, securityAlerts } from './errors.sql'

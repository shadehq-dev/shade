// The errors part's front door for other parts' server code (decision 0048): the error log and security alerts
// (decision 0054).
export { countPermissionRefusal, recordError, type ErrorReport } from './errors'
export { errorLog, errorLogHours, permissionRefusals, pluginRefusals, securityAlerts } from './errors.sql'

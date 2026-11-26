// The health feature's front door (decision 0003): what the plugins' health shares with the features' (`measures.ts`).
import './alerts.ts'

export { FAILED_JOBS_WINDOW_MS, HEALTH_CHECK_INTERVAL_MS, PLUGIN_ERRORS_UNHEALTHY, PLUGIN_UNHEALTHY_ALERT_MS, scheduleRunKey } from './measures.ts'

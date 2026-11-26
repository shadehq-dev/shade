// The mailing lists' front door for other parts' server code (decision 0003): plugins' bulk mail lists, keyed to
// contacts (decisions 0013 point 24, 0002 point 21.12). The plugin SDK exports the plugin's doors.
export { confirmBulkSubscription, importBulkSubscribers, requestBulkSubscription, sendBulkEmail, unsubscribeBulk } from './subscriptions.ts'

// The mailing lists' front door for other parts' server code (decision 0004): plugins' bulk mail lists, keyed to
// contacts (decisions 0010 point 31, 0055 point 7.12). The plugin SDK exports the plugin's doors.
export { confirmBulkSubscription, importBulkSubscribers, requestBulkSubscription, sendBulkEmail, unsubscribeBulk } from './subscriptions.ts'
export { listBulkLists, listBulkSubscribers } from './lists.ts'

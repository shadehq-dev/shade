// The mailing lists' front door for other parts' server code (decision 0003): modules' bulk mail lists, keyed to
// contacts (decisions 0013 point 24, 0002 point 21.12). The module SDK exports the module's doors.
export { confirmBulkSubscription, importBulkSubscribers, requestBulkSubscription, sendBulkEmail, unsubscribeBulk } from './subscriptions.ts'

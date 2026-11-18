// Email's front door for other parts' server code (decision 0004). Grows as parts move off its internals.
export { setEditorLanguages, type EditorLanguages, type EmailLanguage } from './editors.ts'
export { isEmailConfigured, languageGroups, sendEmail, sendEmailInLanguages } from './email.ts'
export { confirmBulkSubscription, importBulkSubscribers, requestBulkSubscription, sendBulkEmail, unsubscribeBulk } from './bulk.ts'
export { handleEmailWebhook } from './events.ts'
export { composeEmail, exportedEmailTemplates, updateEmailTemplate } from './templates.ts'
export { registerAddressWatcher, watchedSuppressionsSince, type AddressWatcher } from './suppressions.ts'
// A message's shape, for parts that send through email (notify).
export { EmailMessage, EmailSubject } from '../shared/email.ts'

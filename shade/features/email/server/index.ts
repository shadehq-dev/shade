// Email's front door for other parts' server code (decision 0004). Grows as parts move off its internals.
export { setContactLanguages, setEditorLanguages, type ContactLanguages, type EditorLanguages, type EmailLanguage } from './editors.ts'
export { isEmailConfigured, languageGroups, sendEmail, sendEmailInLanguages } from './email.ts'
// Bulk mail for the mailing lists (decision 0055 point 7.1): they keep the lists, email sends, blocks and keeps objections.
export { deliverEmail, type BulkDelivery } from './email.ts'
export { addressBlockedNow, bulkSentPerPlugin, registerBulkLists, type BulkLists } from './bulk-lists.ts'
export { countObjections, keepObjection, liftObjection, objectedAmong, objectionSince } from './objections.ts'
export { handleEmailWebhook } from './events.ts'
export { emailsToday } from './today.ts'
export { composeEmail, exportedEmailTemplates, updateEmailTemplate } from './templates.ts'
export { registerAddressWatcher, suppressedAmong, watchedSuppressionsSince, type AddressWatcher } from './suppressions.ts'
// A message's shape, for parts that send through email (notify).
export { EmailMessage, EmailSubject } from '../shared/email.ts'

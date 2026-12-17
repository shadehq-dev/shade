// Email's front door for other parts' server code (decision 0003). Grows as parts move off its internals.
import { mailPort } from '../../../../kernel/service-ports.ts'
import type { EmailDriver } from '../../../../kernel/ports.ts'

/**
 * The mail override port registered for `ctx` (tests, local development), or null when email follows its stored
 * settings (RS10f: the kernel's context names no module, so `ctx.mail` is gone; the module SDK's `ctx.mail` reads the
 * same registered port).
 */
export function mailDriver(ctx?: object): EmailDriver | null {
  return mailPort(ctx)
}

export { setContactLanguages, setEditorLanguages } from './editors.ts'
export { isEmailConfigured, languageGroups, sendEmail, sendEmailInLanguages } from './email.ts'
// Bulk mail for the mailing lists (decision 0002 point 21.1): they keep the lists, email sends, blocks and keeps objections.
export { deliverEmail } from './email.ts'
export { addressBlockedNow, blockedAddressesNow, bulkSentPerModule, registerBulkLists } from './bulk-lists.ts'
export { countObjections, keepObjection, liftObjection, objectedAmong, objectionSince } from './objections.ts'
export { emailsToday } from './today.ts'
export { composeEmail, exportedEmailTemplates, updateEmailTemplate } from './templates.ts'
export { registerAddressWatcher, suppressedAmong, watchedSuppressionsSince } from './suppressions.ts'
// A message's shape, for parts that send through email (notify).
export { EmailMessage, EmailSubject } from '../shared/email.ts'

// Email's front door for other parts' server code (decision 0004). Grows as parts move off its internals.
export { setEditorLanguages, type EditorLanguages, type EmailLanguage } from './editors'
export { isEmailConfigured, languageGroups, sendEmail, sendEmailInLanguages } from './email'
// A message's shape, for parts that send through email (notify).
export { EmailMessage, EmailSubject } from '../shared/email'

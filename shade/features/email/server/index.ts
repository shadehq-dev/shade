// Email's front door for other parts' server code (decision 0048). Grows as parts move off its internals.
export { setEditorLanguages, type EditorLanguages, type EmailLanguage } from './editors'
export { isEmailConfigured, languageGroups, sendEmail } from './email'

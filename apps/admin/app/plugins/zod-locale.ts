import * as z from 'zod'

/** A value that is missing (a field left empty) rather than wrong: `undefined`, `null`, or an empty text where text is needed. */
function isMissing(issue: z.core.$ZodRawIssue): boolean {
  if (issue.code === 'invalid_type') return issue.input === undefined || issue.input === null || issue.input === ''
  // An emptied field fails a format (an email address) or a minimum length, which is also "required" to the editor.
  return (issue.code === 'invalid_format' || (issue.code === 'too_small' && issue.origin === 'string')) && issue.input === ''
}

/**
 * Validation messages from Zod schemas (forms validated in the browser) follow the admin language. A field left empty
 * says it is required, and a value of the wrong type that it isn't valid, instead of Zod's own wording ("Invalid
 * input: expected string, received undefined"), which is written for developers. A message a schema sets itself wins.
 */
export default defineNuxtPlugin((nuxtApp) => {
  const { t } = nuxtApp.$i18n
  const apply = (code: string) => {
    z.config(code === 'nl' ? z.locales.nl() : z.locales.en())
    z.config({
      customError: (issue) => {
        if (isMissing(issue)) return t('common.validation.required')
        if (issue.code === 'invalid_type') return t('common.validation.invalid')
        return undefined
      }
    })
  }
  apply(nuxtApp.$i18n.locale.value)
  nuxtApp.hook('i18n:localeSwitched', ({ newLocale }) => apply(newLocale))
})

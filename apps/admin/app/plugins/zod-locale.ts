import * as z from 'zod'

/** Validation messages from Zod schemas (forms validated in the browser) follow the admin language. */
export default defineNuxtPlugin((nuxtApp) => {
  const apply = (code: string) => {
    z.config(code === 'nl' ? z.locales.nl() : z.locales.en())
  }
  apply(nuxtApp.$i18n.locale.value)
  nuxtApp.hook('i18n:localeSwitched', ({ newLocale }) => apply(newLocale))
})

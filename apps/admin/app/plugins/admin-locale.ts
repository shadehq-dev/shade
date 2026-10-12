/**
 * Picks the admin language: the editor's saved choice (cookie), else the first browser language the admin has,
 * else English. Saves the choice whenever the editor switches.
 */
export default defineNuxtPlugin(async (nuxtApp) => {
  const i18n = nuxtApp.$i18n
  const saved = useCookie<string | null>('shade_admin_locale', { maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' })
  const supported: string[] = i18n.availableLocales
  const fromBrowser = navigator.languages.map(tag => tag.slice(0, 2).toLowerCase()).find(code => supported.includes(code))
  const wanted = saved.value && supported.includes(saved.value) ? saved.value : fromBrowser ?? 'en'
  if (wanted !== i18n.locale.value) await i18n.setLocale(wanted as typeof i18n.locale.value)
  nuxtApp.hook('i18n:localeSwitched', ({ newLocale }) => {
    saved.value = newLocale
    // Also on the account, so emails to this editor are in their language. Signed out (sign-in page): ignored.
    $fetch('/api/account/locale', { method: 'PUT', body: { locale: newLocale } }).catch(() => {})
  })
})

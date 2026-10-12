declare module '#app' {
  interface PageMeta {
    /** Page is reachable without a session (e.g. `/login`). */
    public?: boolean
    /** A plugin's admin page (set by modules/shade-plugins.ts): not found while that plugin is off. */
    plugin?: string
  }
}

/**
 * Loads the session once, then:
 * - redirects signed-out users to `/login?redirect=<path>` on non-public pages;
 * - sends signed-in users away from `/login`;
 * - answers "not found" for a plugin's admin page while the plugin is off (its sidebar entry is gone too).
 */
export default defineNuxtRouteMiddleware(async (to) => {
  const session = useSession()
  if (session.user.value === undefined) await session.fetch()

  if (to.meta.public) {
    if (to.path === '/login' && session.loggedIn.value) return navigateTo('/')
    return
  }

  if (!session.loggedIn.value) {
    return navigateTo({ path: '/login', query: to.fullPath === '/' ? {} : { redirect: to.fullPath } })
  }

  if (to.meta.plugin) {
    const plugins = usePluginSwitch()
    await plugins.load().catch(() => null)
    if (plugins.enabled.value && !plugins.enabled.value.includes(to.meta.plugin)) {
      return abortNavigation(createError({ statusCode: 404, statusMessage: useNuxtApp().$i18n.t('app.error.pluginOff') }))
    }
  }
})

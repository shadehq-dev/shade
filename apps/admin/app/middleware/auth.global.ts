declare module '#app' {
  interface PageMeta {
    /** Page is reachable without a session (e.g. `/login`). */
    public?: boolean
  }
}

/**
 * Loads the session once, then:
 * - redirects signed-out users to `/login?redirect=<path>` on non-public pages;
 * - sends signed-in users away from `/login`.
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
})

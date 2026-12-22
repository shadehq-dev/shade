declare module '#app' {
  interface PageMeta {
    /** Page is reachable without a session (e.g. `/login`). */
    public?: boolean
    /** A module's admin page (set by modules/shade-installed-modules.ts): not found while that module is off. */
    plugin?: string
    /** A core feature's admin page (set by modules/shade-modules.ts): not found while an admin has that module switched off. */
    feature?: string
    /** The action a page needs (`team.read`): without it the page answers "not allowed" instead of loading. */
    can?: import('@shadestack/core/schema').Action
    /** Reachable without `can` for an editor whose role manages others (module roles): the Team screen. */
    orManagesTeam?: true
  }
}

/**
 * Loads the session once, then:
 * - redirects signed-out team members to `/login?redirect=<path>` on non-public pages;
 * - sends signed-in team members away from `/login`;
 * - mounts the server packages' pages once signed in, and tries a path again that only they know;
 * - answers "not found" for a module's admin page while the module is off (its sidebar entry is gone too), and for a
 *   core feature's page while the feature is switched off (decision 0003 point 20.5);
 * - answers "not allowed" for a page whose `meta.can` action the team member does not have (the API refuses it anyway);
 * - after a session ended mid-use (`useSession().ended`), asks the API once more and sends the person to `/login`;
 * - shows the "back soon" screen (`/maintenance`) to a team member the API refused in maintenance mode (decision 0004 point 14).
 */
export default defineNuxtRouteMiddleware(async (to) => {
  const session = useSession()
  if (session.teamMember.value === undefined) await session.fetch()

  // Signing out goes to /login first, while the session still is (useSession().logout).
  if (session.signingOut.value && to.path === '/login') return

  // The API said the session is gone while a screen was open (plugins/api-notices.client.ts): ask once more now that
  // the person moves on, so a sign-in elsewhere in the meantime counts.
  if (session.ended.value) {
    await session.fetch({ force: true }).catch(() => null)
    session.ended.value = !session.loggedIn.value && !useMaintenance().closed.value
  }

  const closed = useMaintenance().closed.value
  if (closed && to.path !== '/maintenance') return navigateTo('/maintenance')
  if (!closed && to.path === '/maintenance') return navigateTo('/')

  if (to.meta.public) {
    if (to.path === '/login' && session.loggedIn.value) return navigateTo('/')
    return
  }

  if (!session.loggedIn.value) {
    return navigateTo({ path: '/login', query: to.fullPath === '/' ? {} : { redirect: to.fullPath } })
  }

  // Server packages' pages join the router now (roadmap 15.3): a link to one of them found no page before.
  const added = await useModulePackages().load().catch(() => false)
  if (added && !to.matched.length) return navigateTo(to.fullPath, { replace: true })

  // A collection page's gate is the collection's own read action, not the generic content.read: a custom role
  // holds exactly its own grants (decision 0010 point 13), so an editor granted only one collection must still
  // reach its pages (the API checks the same action per request anyway). A slug that names no collection is not
  // gated per collection (its action is registered for no one, so even an admin would be refused): the page
  // answers 404 "Unknown collection" itself, as any unknown path does.
  const collectionSlug = to.meta.can === 'content.read' && to.path.startsWith('/collections/') && typeof to.params.slug === 'string'
    ? to.params.slug
    : null
  const canAction = collectionSlug === null
    ? to.meta.can
    : useCollections().bySlug.has(collectionSlug)
      ? `collections.${collectionSlug}.read` as import('@shadestack/core/schema').Action
      : undefined
  if (canAction && !useCan()(canAction) && !(to.meta.orManagesTeam && useManagesTeam().value)) {
    return abortNavigation(createError({ statusCode: 403, statusMessage: useNuxtApp().$i18n.t('app.error.forbidden') }))
  }

  if (to.meta.feature) {
    const plugins = useInstalledModuleSwitch()
    await plugins.load().catch(() => null)
    if (plugins.offModules.value.includes(to.meta.feature)) {
      return abortNavigation(createError({ statusCode: 404, statusMessage: useNuxtApp().$i18n.t('app.error.moduleOff') }))
    }
  }

  if (to.meta.plugin) {
    const plugins = useInstalledModuleSwitch()
    await plugins.load().catch(() => null)
    if (plugins.enabled.value && !plugins.enabled.value.includes(to.meta.plugin)) {
      return abortNavigation(createError({ statusCode: 404, statusMessage: useNuxtApp().$i18n.t('app.error.installedModuleOff') }))
    }
  }
})

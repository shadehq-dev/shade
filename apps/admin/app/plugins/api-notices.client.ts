/**
 * Notices what changes while the admin is open (review P3): a session that ended, and maintenance mode switched on.
 * It watches the answers of SHADE's own API at the one place every call passes, `fetch` ($fetch, useFetch and the
 * packages' pages all end there; Nuxt keeps its own `$fetch` function apart, so wrapping that would miss calls):
 * - a 401 for a lost session sets `useSession().ended`: the screen stays, with the draft on it, under a notice that
 *   asks to sign in again (SessionEndedBanner); the next navigation goes to /login (auth.global.ts);
 * - the maintenance refusal (decision 0004 point 14) shows the "back soon" screen at once, after the unsaved-changes question
 *   when there are edits;
 * - an answer that succeeds again (signed in elsewhere) takes the notice away.
 * It does not change how often the admin asks, or whether asking extends the session.
 */
export default defineNuxtPlugin(() => {
  const session = useSession()
  const maintenance = useMaintenance()
  const router = useRouter()
  const native = globalThis.fetch.bind(globalThis)

  /** The path (with its query) of a call to this origin, else null. */
  function pathOf(input: Parameters<typeof fetch>[0]): string | null {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href)
    return url.origin === location.origin ? url.pathname + url.search : null
  }

  async function notice(response: Response) {
    const error = { statusCode: response.status, data: await response.json().catch(() => null) as unknown }
    if (sessionEndedBy(error) && !router.currentRoute.value.meta.public) {
      session.ended.value = true
      return
    }
    const refused = maintenanceRefusalOf(error)
    if (refused && !maintenance.closed.value) {
      maintenance.closed.value = refused
      if (router.currentRoute.value.path !== '/maintenance') void navigateTo('/maintenance')
    }
  }

  globalThis.fetch = async (input, init) => {
    const response = await native(input, init)
    const path = pathOf(input)
    if (path && isSessionCall(path)) {
      if (response.ok) session.ended.value = false
      else if (response.status === 401 || response.status === 503) void notice(response.clone())
    }
    return response
  }
})

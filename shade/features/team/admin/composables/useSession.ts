import { isNavigationFailure, NavigationFailureType } from 'vue-router'
import type { CurrentTeamMember, LoginInput, LoginResponse, TwoFactorCodeInput } from '../../shared/auth.ts'

/**
 * Signed-in team member state, shared across the app.
 * `team member` is `undefined` until `fetch()` has run once, `null` when signed out.
 */
export function useSession() {
  const teamMember = useState<CurrentTeamMember | null | undefined>('session:teamMember', () => undefined)

  const loggedIn = computed(() => !!teamMember.value)
  /** The API said the session is gone while a screen was open (plugins/api-notices.client.ts): the screen stays, under a notice. */
  const ended = useState<boolean>('session:ended', () => false)
  /** Signing out is under way: `/login` is reachable although the session still is (auth.global.ts). */
  const signingOut = useState<boolean>('session:signing-out', () => false)

  /**
   * Loads the current team member from `GET /api/auth/me` into `team member`.
   * A 401 means signed out: sets `team member` to `null` (does not throw). In maintenance mode a team member who may not work
   * gets the refusal (decision 0004 point 14): `team member` is `null` too and `useMaintenance().closed` holds the admin's message, so
   * the admin shows the "back soon" screen. Other errors propagate.
   * Pass `force` to refetch even when already loaded.
   */
  async function fetch(options: { force?: boolean } = {}): Promise<CurrentTeamMember | null> {
    if (teamMember.value !== undefined && !options.force) return teamMember.value
    try {
      teamMember.value = await $fetch<CurrentTeamMember>('/api/auth/me')
      // An editor who never switched language: remember the one the admin opened in, for emails to them.
      const current = useNuxtApp().$i18n.locale.value
      if (teamMember.value && !teamMember.value.locale) $fetch('/api/me/locale', { method: 'PUT', body: { locale: current } }).catch(() => {})
    } catch (error) {
      const refused = maintenanceRefusalOf(error)
      if (refused) useMaintenance().closed.value = refused
      else if ((error as { statusCode?: number }).statusCode !== 401) throw error
      teamMember.value = null
      return null
    }
    useMaintenance().closed.value = null
    return teamMember.value
  }

  /** Goes to `route.query.redirect` (only a same-origin path starting with `/`) or `/`. */
  async function enter(): Promise<void> {
    const redirect = useRoute().query.redirect
    // `//evil.example` and `/\evil.example` are protocol-relative: only accept a plain absolute path.
    const safe = typeof redirect === 'string' && /^\/(?![/\\])/.test(redirect) ? redirect : '/'
    await navigateTo(safe)
  }

  /**
   * `POST /api/auth/login`. Signed in: loads the team member from `/api/auth/me` (with the site's time zone) and enters the admin, resolves `'signed-in'`. Editors with
   * two-factor resolve `'two-factor'`: the form then asks for the code (`verifyTwoFactor`).
   * On 401 / 422 / 429 rethrows so the form can show the message.
   */
  async function login(input: LoginInput): Promise<'signed-in' | 'two-factor'> {
    const result = await $fetch<LoginResponse>('/api/auth/login', { method: 'POST', body: input })
    if (result.twoFactorRequired) return 'two-factor'
    await fetch({ force: true })
    await enter()
    return 'signed-in'
  }

  /** Second step for editors with two-factor: a code from their app or a backup code. */
  async function verifyTwoFactor(input: TwoFactorCodeInput): Promise<void> {
    await $fetch('/api/auth/two-factor', { method: 'POST', body: input })
    await fetch({ force: true })
    await enter()
  }

  /** After a passkey sign-in (the session cookie is set): loads the team member and enters the admin. */
  async function enterAfterPasskey(): Promise<void> {
    await fetch({ force: true })
    await enter()
  }

  /**
   * Signs out: first goes to `/login`, so the unsaved-changes question comes before anything ends (a "Keep editing"
   * answer leaves the session as it was). Then `POST /api/auth/logout`; when that fails the person is told, taken
   * back, and stays signed in. Then the admin loads again, so nothing of this session stays in the tab (cached data,
   * the packages' pages, the module switch).
   */
  async function logout(): Promise<void> {
    const back = useRoute().fullPath
    signingOut.value = true
    try {
      const left = await navigateTo('/login')
      if (isNavigationFailure(left, NavigationFailureType.aborted | NavigationFailureType.cancelled)) return
      try {
        await $fetch('/api/auth/logout', { method: 'POST' })
      } catch (error) {
        const { $i18n } = useNuxtApp()
        useToast().add({ title: $i18n.t('app.session.signOutFailed'), description: apiErrorMessage(error), color: 'error' })
        await navigateTo(back)
        return
      }
    } finally {
      signingOut.value = false
    }
    teamMember.value = null
    ended.value = false
    reloadNuxtApp({ path: '/login', persistState: false })
  }

  return { teamMember, loggedIn, ended, signingOut, fetch, login, verifyTwoFactor, enterAfterPasskey, logout }
}

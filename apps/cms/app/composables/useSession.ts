import type { LoginInput, User } from '@shadecms/shade/schema'

/**
 * Signed-in user state, shared across the app.
 * `user` is `undefined` until `fetch()` has run once, `null` when signed out.
 */
export function useSession() {
  const user = useState<User | null | undefined>('session:user', () => undefined)

  const loggedIn = computed(() => !!user.value)

  /**
   * Loads the current user from `GET /api/auth/me` into `user`.
   * A 401 means signed out: sets `user` to `null` (does not throw). Other errors propagate.
   * Pass `force` to refetch even when already loaded.
   */
  async function fetch(options: { force?: boolean } = {}): Promise<User | null> {
    if (user.value !== undefined && !options.force) return user.value
    try {
      user.value = await $fetch<User>('/api/auth/me')
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode !== 401) throw error
      user.value = null
    }
    return user.value
  }

  /**
   * `POST /api/auth/login`; on success stores the returned user and navigates to
   * `route.query.redirect` (only when it is a same-origin path starting with `/`) or `/`.
   * On 401 / 422 rethrows so the form can show the message.
   */
  async function login(input: LoginInput): Promise<void> {
    user.value = await $fetch<User>('/api/auth/login', { method: 'POST', body: input })
    const redirect = useRoute().query.redirect
    // `//evil.example` and `/\evil.example` are protocol-relative: only accept a plain absolute path.
    const safe = typeof redirect === 'string' && /^\/(?![/\\])/.test(redirect) ? redirect : '/'
    await navigateTo(safe)
  }

  /** `POST /api/auth/logout`, clears `user`, navigates to `/login`. */
  async function logout(): Promise<void> {
    try {
      await $fetch('/api/auth/logout', { method: 'POST' })
    } finally {
      user.value = null
      await navigateTo('/login')
    }
  }

  return { user, loggedIn, fetch, login, logout }
}

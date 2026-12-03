import { generateKeyPairSync, type KeyObject } from 'node:crypto'
import { createTeamAuth, createTeamMember, SYSTEM_ACTOR_ID, updateTeamMember } from '@shadestack/core/services'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import * as tables from '@shadestack/core/testing'
import { and, eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/bootstrap/app.ts'
import type { Runtime } from '../../src/bootstrap/runtime.ts'
import { baseContext } from '../../src/http/context.ts'
import { TEST_PASSWORD as PASSWORD } from '../testing/auth.ts'
import { cookieOf, postJson } from '../testing/http.ts'
import { startTestOidcProvider, type TestOidcProvider } from '../testing/oidc-provider.ts'
import { memoryRedis } from '../testing/redis.ts'
import { testRuntime } from '../testing/runtime.ts'

/*
 * Team sign-in through an identity provider (decision 0009 point 10), from SHADE's start route through the provider's
 * answer at Better Auth's callback, against a stand-in Keycloak realm on this machine.
 */

const IP = { 'x-forwarded-for': '203.0.113.7' }

describe('team sign-in through an identity provider (decision 0009 point 10)', () => {
  let provider: TestOidcProvider
  let test: TestDatabase
  beforeAll(async () => {
    provider = await startTestOidcProvider()
  })
  afterAll(async () => {
    await provider.close()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await test.drop()
  })

  /** The real app, its team's sign-in on the test database with the stand-in realm as its provider. */
  function app(env: Record<string, string> = {}) {
    const runtime: Runtime = testRuntime({
      SHADE_OIDC_KEYCLOAK_ISSUER: provider.issuer,
      SHADE_OIDC_KEYCLOAK_CLIENT_ID: provider.clientId,
      SHADE_OIDC_KEYCLOAK_CLIENT_SECRET: provider.clientSecret,
      SHADE_OIDC_DOMAINS: 'example.org',
      ...env
    }, { redis: memoryRedis() })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => 'https://www.example.test', plugins: async () => ({ plugins: [], routes: new Map(), schedules: [] }) })
    Object.defineProperty(runtime, 'auth', { value: createTeamAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: runtime.config.adminUrl, oidc: runtime.config.oidc }) })
    return { api: createApp(runtime), runtime }
  }

  const system = (runtime: Runtime) => ({ ...baseContext(runtime, 'cli'), actor: { id: SYSTEM_ACTOR_ID, role: 'admin' as const, name: 'CLI' } })

  /** A team member, with a password or (by default) none, as one who was invited. */
  async function member(runtime: Runtime, input: { email: string, role?: 'admin' | 'editor' | 'ai', password?: string, active?: boolean }) {
    const created = await createTeamMember(system(runtime), { email: input.email, name: 'Ada', role: input.role ?? 'editor', ...(input.password ? { password: input.password } : {}) })
    if (input.active === false) await test.owner.update(tables.teamMembers).set({ active: false }).where(eq(tables.teamMembers.id, created.id))
    return created
  }

  /** Signs in through the realm, which says the person has these claims: Better Auth's answer to the callback. */
  async function signInThrough(api: ReturnType<typeof app>['api'], claims: Record<string, unknown>, options: { state?: string, key?: KeyObject } = {}) {
    const started = await postJson(api, '/api/auth/oidc/keycloak', {}, IP)
    expect(started.status).toBe(200)
    const { url } = await started.json() as { url: string }
    const authorize = new URL(url)
    expect(authorize.origin + authorize.pathname).toBe(`${provider.issuer}/protocol/openid-connect/auth`)
    const code = provider.codeFor(url, claims, options.key ? { key: options.key } : {})
    const state = options.state ?? authorize.searchParams.get('state')!
    return api.request(`/api/auth/callback/keycloak?code=${code}&state=${encodeURIComponent(state)}`, { headers: { cookie: cookieOf(started), ...IP } })
  }

  const verified = (email: string, sub = 'realm-user-1') => ({ sub, email, email_verified: true, name: 'Ada Realm' })
  const refusedTo = (response: Response, admin: string) => {
    expect(response.status).toBe(302)
    const location = new URL(response.headers.get('location')!)
    expect(location.origin + location.pathname).toBe(`${admin}/login`)
    expect(location.searchParams.get('error')).toBeTruthy()
  }
  const audits = (action: string) => test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, action))

  it('lists the providers for the sign-in page, and starts with PKCE, state and a nonce, asking only openid email profile', async () => {
    const { api } = app()
    expect(await (await api.request('/api/auth/providers')).json()).toEqual({ providers: ['keycloak'], required: false })
    const started = await postJson(api, '/api/auth/oidc/keycloak', {}, IP)
    const authorize = new URL((await started.json() as { url: string }).url).searchParams
    expect(authorize.get('code_challenge_method')).toBe('S256')
    expect(authorize.get('state')).toBeTruthy()
    expect(authorize.get('nonce')).toBeTruthy()
    expect(authorize.get('scope')!.split(' ').sort()).toEqual(['email', 'openid', 'profile'])
    expect((await postJson(api, '/api/auth/oidc/google', {}, IP)).status).toBe(404)
  })

  it('signs an invited team member in by their verified address, accepts the invitation and keeps no provider tokens', async () => {
    const { api, runtime } = app()
    const ada = await member(runtime, { email: 'Ada@example.org' })
    await test.owner.insert(tables.teamLinks).values({ kind: 'password', key: 'invitation-hash', memberId: ada.id, expiresAt: new Date(Date.now() + 60_000) })

    const answer = await signInThrough(api, verified('ada@example.org'))
    expect(answer.status).toBe(302)
    expect(answer.headers.get('location')).toBe(`${runtime.config.adminUrl}/`)
    const me = await api.request('/api/auth/me', { headers: { cookie: cookieOf(answer) } })
    expect((await me.json() as { id: string }).id).toBe(ada.id)

    const [link] = await test.owner.select().from(tables.teamCredentials).where(and(eq(tables.teamCredentials.memberId, ada.id), eq(tables.teamCredentials.providerId, 'keycloak')))
    expect(link).toMatchObject({ providerAccountId: 'realm-user-1', accessToken: null, refreshToken: null, idToken: null })
    expect(await test.owner.select().from(tables.teamLinks).where(eq(tables.teamLinks.memberId, ada.id))).toEqual([])
    expect((await audits('team.login')).map(entry => entry.meta)).toEqual([expect.objectContaining({ method: 'oidc' })])
    // The provider's name is not taken over.
    expect((await test.owner.select().from(tables.teamMembers).where(eq(tables.teamMembers.id, ada.id)))[0]!.name).toBe('Ada')

    // A second sign-in goes by the link.
    expect((await signInThrough(api, verified('ada@example.org'))).headers.get('location')).toBe(`${runtime.config.adminUrl}/`)
  })

  it('refuses an unknown address, another domain, an unverified address, an inactive or AI team member: nothing is created or linked', async () => {
    const { api, runtime } = app()
    await member(runtime, { email: 'ada@example.org' })
    await member(runtime, { email: 'off@example.org', active: false })
    await member(runtime, { email: 'bot@example.org', role: 'ai' })
    const admin = runtime.config.adminUrl
    refusedTo(await signInThrough(api, verified('nobody@example.org')), admin)
    refusedTo(await signInThrough(api, verified('ada@elsewhere.example')), admin)
    refusedTo(await signInThrough(api, { sub: 'u', email: 'ada@example.org', email_verified: false }), admin)
    refusedTo(await signInThrough(api, verified('off@example.org', 'u2')), admin)
    refusedTo(await signInThrough(api, verified('bot@example.org', 'u3')), admin)
    expect(await test.owner.select().from(tables.teamCredentials).where(eq(tables.teamCredentials.providerId, 'keycloak'))).toEqual([])
    expect(await test.owner.select().from(tables.teamSessions)).toEqual([])
    const failed = await audits('team.login-failed')
    expect(failed).toHaveLength(5)
    expect(failed.map(entry => entry.meta)).toEqual(Array(5).fill(expect.objectContaining({ method: 'oidc', provider: 'keycloak' })))
  })

  it('refuses a token signed with another key, and an answer whose state is not this browser\'s', async () => {
    const { api, runtime } = app()
    await member(runtime, { email: 'ada@example.org' })
    refusedTo(await signInThrough(api, verified('ada@example.org'), { key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey }), runtime.config.adminUrl)
    refusedTo(await signInThrough(api, verified('ada@example.org'), { state: 'forged' }), runtime.config.adminUrl)
    expect(await test.owner.select().from(tables.teamSessions)).toEqual([])
  })

  it('ends the link when the team member\'s address changes, and refuses the provider\'s account for the new one until it matches', async () => {
    const { api, runtime } = app()
    const ada = await member(runtime, { email: 'ada@example.org' })
    await signInThrough(api, verified('ada@example.org'))
    await updateTeamMember(system(runtime), ada.id, { email: 'ada.l@example.org' })
    expect(await test.owner.select().from(tables.teamCredentials).where(eq(tables.teamCredentials.providerId, 'keycloak'))).toEqual([])
    // The provider still says the old address: no one has it now.
    refusedTo(await signInThrough(api, verified('ada@example.org')), runtime.config.adminUrl)
    expect((await signInThrough(api, verified('ada.l@example.org'))).headers.get('location')).toBe(`${runtime.config.adminUrl}/`)
  })

  it('never serves Better Auth\'s own social sign-in, so an ID token from the browser signs no one in', async () => {
    const { api } = app()
    const sent = await postJson(api, '/api/auth/sign-in/social', { provider: 'keycloak', idToken: { token: 'x' } }, IP)
    expect(sent.status).toBe(404)
  })

  describe('with SHADE_OIDC_REQUIRED', () => {
    it('refuses an editor\'s password, sends them no reset link or invitation, and lets admins keep theirs', async () => {
      const { api, runtime } = app({ SHADE_OIDC_REQUIRED: 'true' })
      expect(await (await api.request('/api/auth/providers')).json()).toEqual({ providers: ['keycloak'], required: true })
      await member(runtime, { email: 'ed@example.org', password: PASSWORD })
      await member(runtime, { email: 'root@example.org', role: 'admin', password: PASSWORD })

      const editor = await postJson(api, '/api/auth/login', { email: 'ed@example.org', password: PASSWORD }, IP)
      expect(editor.status).toBe(401)
      expect(await editor.json()).toMatchObject({ error: { key: 'team.errors.signInThroughProvider' } })
      // A wrong password is still only a wrong password.
      expect(await (await postJson(api, '/api/auth/login', { email: 'ed@example.org', password: `${PASSWORD}x` }, IP)).json()).toMatchObject({ error: { key: 'team.errors.invalidLogin' } })
      const root = await postJson(api, '/api/auth/login', { email: 'root@example.org', password: PASSWORD }, IP)
      expect(root.status).toBe(200)
      // The Team screen shows admins the providers read-only, with the redirect address to register; never a secret.
      const settings = await api.request('/api/team/sign-in', { headers: { cookie: cookieOf(root) } })
      expect(await settings.json()).toEqual({
        providers: [{ id: 'keycloak', redirectUri: `${runtime.config.adminUrl}/api/auth/callback/keycloak` }],
        domains: ['example.org'],
        required: true
      })
      // No reset link for the editor: the provider is how they sign in.
      expect((await postJson(api, '/api/auth/forgot-password', { email: 'ed@example.org' }, IP)).status).toBe(200)
      expect(await test.owner.select().from(tables.teamLinks).where(eq(tables.teamLinks.kind, 'password'))).toEqual([])
      // The editor signs in through the provider.
      const signedIn = await signInThrough(api, verified('ed@example.org'))
      expect(signedIn.headers.get('location')).toBe(`${runtime.config.adminUrl}/`)
      expect((await api.request('/api/team/sign-in', { headers: { cookie: cookieOf(signedIn) } })).status).toBe(403)

      const ctx = { ...system(runtime), teamOidcRequired: true }
      await expect(createTeamMember(ctx, { email: 'new@example.org', name: 'New', role: 'editor', invite: true })).rejects.toMatchObject({ issues: [expect.objectContaining({ key: 'team.errors.inviteThroughProvider' })] })
    })
  })
})

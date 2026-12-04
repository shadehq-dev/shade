import { fileURLToPath } from 'node:url'
import * as tables from '@shadestack/core/testing'
import { createTeamMember, createVault, rotateSecrets, uninstallModule, updateModuleSettings, type ServiceContext } from '@shadestack/core/services'
import { stubModuleNetwork } from '@shadestack/core/testing'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { loadDevModules, loadModules, type LoadedModules } from '@shadestack/core/installed'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../../src/bootstrap/app.ts'
import { baseContext } from '../../../src/http/context.ts'
import type { Runtime } from '../../../src/bootstrap/runtime.ts'
import { testRuntimeOn } from '../../testing/app.ts'
import { signInTeam, systemContext } from '../../testing/auth.ts'
import { JSON_HEADERS as json } from '../../testing/http.ts'
import { mockAuthorizationServer, MOCK_CLIENT_ID, MOCK_CLIENT_SECRET, type MockAuthorizationServer } from '../../testing/oauth-server.ts'
import { memoryRedis } from '../../testing/redis.ts'

/*
 * The OAuth2 client (decision 0002 point 9.9, batch C2), end to end on the real app: core's oauth-probe fixture,
 * written against the public module SDK, connects an account at a mock authorization server with the authorization
 * code flow and PKCE, reads the provider's API with the sealed token, refreshes it, and loses it on uninstall.
 */

const fixtures = fileURLToPath(new URL('../../../../../shade/test/testing/fixtures/modules', import.meta.url))
const ADMIN = 'https://admin.example.test'
const REDIRECT = `${ADMIN}/api/packages/oauth/callback`
const OLD_SECRET = 'x'.repeat(32)

describe('OAuth2 connections of a plugin (decision 0002 point 9.9)', () => {
  let test: TestDatabase
  let loaded: LoadedModules
  let runtime: Runtime
  let mock: MockAuthorizationServer
  let restore = () => {}
  let redis: ReturnType<typeof memoryRedis>
  let address = 0
  const cookies: Record<string, string> = {}

  beforeAll(async () => {
    test = await createTestDatabase()
    const [probe] = await loadDevModules([`${fixtures}/oauth-probe`])
    loaded = await loadModules([probe!.plugin], { db: test.db, owner: test.owner, migrate: true, modulesDir: fixtures })
  })
  afterAll(async () => {
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
    await test.drop()
  })
  beforeEach(async () => {
    for (const table of [tables.moduleOauthGrants, tables.moduleOauthStates, tables.auditLog, tables.modules, tables.moduleBackups]) await test.owner.delete(table)
    mock = mockAuthorizationServer(REDIRECT)
    restore = stubModuleNetwork({ resolve: async () => ['8.8.8.8'], send: (url, request) => mock.send(url, request) })
    runtime = testRuntimeOn(test.db, { env: { SHADE_API_URL: ADMIN }, redis: redis = memoryRedis(), plugins: loaded, teamAuth: ADMIN })
    const system = systemContext(test.db)
    for (const name of ['anna', 'bram']) {
      const exists = (await test.owner.select().from(tables.teamMembers).where(eq(tables.teamMembers.email, `${name}@example.test`))).length
      if (!exists) await createTeamMember(system, { email: `${name}@example.test`, name, role: 'admin', password: 'een-lang-genoeg-wachtwoord' })
      cookies[name] = await signInTeam((path, init) => send(path, init), `${name}@example.test`)
    }
    await updateModuleSettings(admin(), 'oauth-probe', { values: { mockClientId: MOCK_CLIENT_ID, mockClientSecret: MOCK_CLIENT_SECRET } })
    await test.owner.update(tables.modules).set({ enabled: true }).where(eq(tables.modules.name, 'oauth-probe'))
  })
  afterEach(() => restore())

  const admin = (): ServiceContext => ({ ...baseContext(runtime, 'admin'), actor: systemContext(test.db).actor })
  function send(path: string, init: { method?: string, headers?: Record<string, string>, body?: string } = {}) {
    return Promise.resolve(createApp(runtime).request(path, { ...init, headers: { 'origin': ADMIN, 'x-forwarded-for': `2001:db8:${(++address).toString(16)}::1`, ...init.headers } }))
  }
  const as = (who: string) => ({ cookie: cookies[who]! })
  /** Starts a connection as `who`: the provider's address. */
  async function start(who: string, input: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
    const response = await send('/api/packages/oauth/oauth-probe/mock/start', { method: 'POST', headers: { ...json, ...as(who), ...headers }, body: JSON.stringify(input) })
    expect(response.status).toBe(200)
    return (await response.json() as { url: string }).url
  }
  /** The provider sending `who`'s browser back to the callback (a top-level navigation from another site). */
  const back = (who: string | null, callback: string) => send(callback, { headers: { ...(who ? as(who) : {}), 'sec-fetch-site': 'cross-site' } })
  async function connect(who = 'anna') {
    const response = await back(who, mock.approve(await start(who)).callback)
    expect(response.status).toBe(302)
    return response
  }
  const me = (who = 'anna') => send('/api/packages/oauth-probe/me', { headers: as(who) })
  const audits = async (action: string) => (await test.owner.select().from(tables.auditLog)).filter(entry => entry.action === action)
  const grant = async () => (await test.owner.select().from(tables.moduleOauthGrants))[0]
  /** Waits until `done` holds (at most 5 s). */
  async function until(done: () => boolean) {
    for (let waited = 0; !done(); waited += 20) {
      if (waited > 5_000) throw new Error('waited too long')
      await new Promise(resolve => setTimeout(resolve, 20))
    }
  }
  /** Makes the provider slow: refreshes are counted, then answered when the test says so. */
  function holdRefreshes() {
    let answer = () => {}
    mock.slow = new Promise<void>((resolve) => {
      answer = resolve
    })
    return { answer: () => {
      mock.slow = null
      answer()
    } }
  }

  it('connects an account with PKCE, reads the provider with it, and keeps its tokens sealed', async () => {
    const response = await connect()
    expect(response.headers.get('location')).toBe('/modules?oauth=connected')
    expect(mock.calls.exchanges).toBe(1)
    const row = await grant()
    expect(row).toMatchObject({ module: 'oauth-probe', provider: 'mock', account: 'default', status: 'connected', scope: 'profile.read' })
    for (const issued of mock.issued) expect(JSON.stringify(row)).not.toContain(issued)
    expect(row!.accessTokenSealed).toMatch(/^v2\./)
    expect(await (await me()).json()).toEqual({ name: 'Probe Person', scope: 'profile.read' })
    expect(mock.calls.reads).toEqual([mock.issued[0]])
    // The module lists its accounts, never their tokens.
    const accounts = await (await send('/api/packages/oauth-probe/accounts', { headers: as('anna') })).text()
    expect(accounts).toContain('"status":"connected"')
    for (const issued of mock.issued) expect(accounts).not.toContain(issued)
    expect(await audits('packages.oauth.connect')).toHaveLength(1)
  })

  it('sends the one configured redirect address, whatever host the request names, and only back to admin paths', async () => {
    const url = new URL(await start('anna', {}, { 'host': 'evil.example', 'x-forwarded-host': 'evil.example' }))
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/)
    for (const returnTo of ['https://evil.example/', '//evil.example/x', '/\\evil.example']) {
      const refused = await send('/api/packages/oauth/oauth-probe/mock/start', { method: 'POST', headers: { ...json, ...as('anna') }, body: JSON.stringify({ returnTo }) })
      expect(refused.status, returnTo).toBe(422)
    }
    // The provider holds the address to the one registered: another is refused there, before any code.
    const elsewhere = mockAuthorizationServer('https://evil.example/api/packages/oauth/callback')
    expect(() => elsewhere.approve(url.toString())).toThrow(/redirect_uri/)
  })

  it('finishes a connection only in the session that started it (CSRF on the callback), audited once a minute', async () => {
    const { callback } = mock.approve(await start('anna'))
    // Bram's browser, sent to Anna's callback by a link: refused, and the state is spent.
    expect((await back('bram', callback)).status).toBe(403)
    expect((await back(null, callback)).status).toBe(403)
    expect((await back('anna', callback)).status).toBe(403)
    expect(mock.calls.exchanges).toBe(0)
    expect(await grant()).toBeUndefined()
    const refused = await audits('protection.oauth-refused')
    expect(refused.map(entry => entry.meta)).toEqual([{ reason: 'other-session' }, { reason: 'unknown-state' }])
    // A state never given, or none.
    expect((await back('anna', '/api/packages/oauth/callback?code=x&state=forged')).status).toBe(403)
    expect((await back('anna', '/api/packages/oauth/callback?code=x')).status).toBe(403)
    expect(await audits('protection.oauth-refused')).toHaveLength(2)
  })

  it('makes a stolen or replayed code worthless: it needs the session\'s state and the verifier, once', async () => {
    const { code } = mock.approve(await start('anna'))
    // A code captured on the way, brought with a state of the thief's own.
    expect((await back('anna', `/api/packages/oauth/callback?code=${code}&state=${encodeURIComponent((new URL(await start('bram'))).searchParams.get('state')!)}`)).status).toBe(403)
    expect(mock.calls.exchanges).toBe(0)
    // The callback that worked, sent again: the state was taken once.
    const { callback } = mock.approve(await start('anna'))
    expect((await back('anna', callback)).status).toBe(302)
    expect((await back('anna', callback)).status).toBe(403)
    expect(mock.calls.exchanges).toBe(1)
    // The provider refuses the code without the verifier whose challenge it carried.
    const other = mock.approve(await start('anna'))
    const without = await mock.send(new URL('https://auth.oauth-probe.test/token'), {
      method: 'POST',
      headers: new Headers(),
      body: new TextEncoder().encode(new URLSearchParams({ grant_type: 'authorization_code', code: other.code, redirect_uri: REDIRECT, client_id: MOCK_CLIENT_ID, client_secret: MOCK_CLIENT_SECRET, code_verifier: 'a'.repeat(43) }).toString())
    })
    expect(without.status).toBe(400)
  })

  it('refreshes the access token before it ends, keeping the rotated refresh token', async () => {
    mock.expiresIn = 30
    await connect()
    mock.expiresIn = 3600
    expect((await me()).status).toBe(200)
    expect(mock.calls.refreshes).toBe(1)
    expect((await me()).status).toBe(200)
    expect(mock.calls.refreshes).toBe(1)
    // The provider rotated the refresh token; the old one is refused there, and SHADE keeps the new one.
    expect(mock.calls.reads).toEqual([mock.issued[2], mock.issued[2]])
    const row = await grant()
    for (const issued of mock.issued) expect(JSON.stringify(row)).not.toContain(issued)
  })

  it('refreshes once when several requests find the token ending at the same time', async () => {
    mock.expiresIn = 30
    await connect()
    mock.expiresIn = 3600
    const answers = await Promise.all([me(), me(), me(), me()])
    expect(answers.map(answer => answer.status)).toEqual([200, 200, 200, 200])
    // One refresh token sent once: the provider rotates them and would refuse a second use (a 409 above).
    expect(mock.calls.refreshes).toBe(1)
    expect(await grant()).toMatchObject({ status: 'connected', refreshingUntil: null })
  })

  it('holds no transaction or row lock while a slow provider answers, and the others wait for its token', async () => {
    mock.expiresIn = 30
    await connect()
    mock.expiresIn = 3600
    const slow = holdRefreshes()
    const first = me()
    await until(() => mock.calls.refreshes === 1)
    // The refresh token is claimed in the row, not locked: another connection takes the row's lock at once.
    expect((await grant())!.refreshingUntil).not.toBeNull()
    await test.db.transaction(async (tx) => {
      await tx.execute(sql`select id from module_oauth_grants for update nowait`)
    })
    const second = me()
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(mock.calls.refreshes).toBe(1)
    slow.answer()
    expect([(await first).status, (await second).status]).toEqual([200, 200])
    expect(mock.calls.refreshes).toBe(1)
    expect(mock.calls.reads.slice(-2)).toEqual([mock.issued[2], mock.issued[2]])
  })

  it('never sends a refresh token twice when the lease is lost mid-call: the claim in the row outlasts it', async () => {
    mock.expiresIn = 30
    await connect()
    mock.expiresIn = 3600
    const slow = holdRefreshes()
    const first = me()
    await until(() => mock.calls.refreshes === 1)
    // Redis restarts and keeps nothing: the lease is gone, and another request takes it.
    redis.ports.restart()
    const second = me()
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(mock.calls.refreshes).toBe(1)
    slow.answer()
    expect([(await first).status, (await second).status]).toEqual([200, 200])
    expect(mock.calls.refreshes).toBe(1)
    expect(await grant()).toMatchObject({ status: 'connected', refreshingUntil: null })
  })

  it('marks the account broken when the provider refuses its refresh token, audited once', async () => {
    mock.expiresIn = 30
    await connect()
    mock.refresh = 'invalid_grant'
    expect((await me()).status).toBe(409)
    expect((await me()).status).toBe(409)
    expect(mock.calls.refreshes).toBe(1)
    expect(await grant()).toMatchObject({ status: 'broken', lastError: 'invalid_grant' })
    expect((await audits('packages.oauth.refresh-failed')).map(entry => entry.meta)).toEqual([{ provider: 'mock', account: 'default', reason: 'invalid_grant', code: 'invalid_grant' }])
    // Connecting again mends it.
    mock.expiresIn = 3600
    await connect()
    expect(await grant()).toMatchObject({ status: 'connected', lastError: null })
    expect((await me()).status).toBe(200)
  })

  it('answers 503 while the provider does not answer a refresh, audited once a minute, keeping the account', async () => {
    mock.expiresIn = 30
    await connect()
    mock.refresh = 'down'
    expect((await me()).status).toBe(503)
    expect((await me()).status).toBe(503)
    expect(mock.calls.refreshes).toBe(2)
    expect(await grant()).toMatchObject({ status: 'connected' })
    expect(await audits('packages.oauth.refresh-failed')).toHaveLength(1)
  })

  it('revokes the tokens at the provider when the plugin is uninstalled, and never backs them up', async () => {
    await connect()
    const refresh = mock.issued[1]!
    await test.owner.update(tables.modules).set({ enabled: false }).where(eq(tables.modules.name, 'oauth-probe'))
    await uninstallModule(admin(), 'oauth-probe', { confirm: 'oauth-probe' })
    expect(mock.calls.revoked).toEqual([refresh])
    expect(await grant()).toBeUndefined()
    const [backup] = await test.owner.select().from(tables.moduleBackups)
    for (const issued of mock.issued) expect(JSON.stringify(backup)).not.toContain(issued)
    expect((await audits('packages.uninstall'))[0]?.meta).toMatchObject({ oauthAccounts: 1 })
  })

  it('revokes an account an admin disconnects', async () => {
    await connect()
    expect((await send('/api/packages/oauth/oauth-probe/mock/default', { method: 'DELETE', headers: as('anna') })).status).toBe(204)
    expect(mock.calls.revoked).toEqual([mock.issued[1]])
    expect(await grant()).toBeUndefined()
    expect(await audits('packages.oauth.disconnect')).toHaveLength(1)
    expect((await me()).status).toBe(404)
  })

  it('seals the tokens again with the new key on rotate-secrets', async () => {
    await connect()
    const NEW_SECRET = 'a-new-app-secret-of-at-least-32-characters'
    const vault = createVault(NEW_SECRET, 'shade:plugin-settings', [OLD_SECRET])
    const result = await rotateSecrets({ ...admin(), vault }, { keys: { current: NEW_SECRET, previous: [OLD_SECRET] }, plugins: [] })
    expect(result.stores.oauthTokens).toEqual({ resealed: 2, unreadable: 0, skipped: 0 })
    const row = await grant()
    expect(vault.isCurrent(row!.accessTokenSealed) && vault.isCurrent(row!.refreshTokenSealed!)).toBe(true)
    expect(vault.open(row!.refreshTokenSealed!)).toBe(mock.issued[1])
  })
})

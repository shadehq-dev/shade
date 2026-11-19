import { createHmac } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as tables from '@shadestack/core/tables'
import { roleGrants } from '@shadestack/core/permissions'
import {
  createApiToken,
  createCustomRole,
  createTeamAuth,
  createEntry,
  createSchedule,
  createTeamMember,
  createAccountAuth,
  listAudit,
  submitForReview,
  type ServiceContext
} from '@shadestack/core/services'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { loadDevPlugins, setPluginSwitch, setUntrustedPlugins, type LoadedPlugins } from '@shadestack/core/plugins'
import { serve, type ServerType } from '@hono/node-server'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// The collections with tables beside core's (core has no built-in collections since decision 0049 point 3): the entry-probe fixture's.
import { loadEntryProbe, PAGES, POSTS, resetEntryProbe } from '../../../../shade/test/testing/fixtures/plugins/entry-probe/testing.ts'
import { accountProbeNotes } from '../../../../shade/test/testing/fixtures/plugins/account-probe/server/notes.sql.ts'
import { createApp } from '../../src/bootstrap/app.ts'
import type { Runtime } from '../../src/bootstrap/runtime.ts'
import { memoryRedis } from '../testing/redis.ts'
import { apiDocument } from '../../src/http/openapi.ts'
import { ACCESS, ACTORS, type Actor } from './access-table.ts'
import { accessPart, accessParts } from './access-parts.ts'
import { ADMIN, concrete, fixtures, IN_A_MONTH, INPUT, MIDDLEWARE, onCollection, passed, PASSWORD, PIXEL, SITE, WEBHOOK_HEADER, WEBHOOK_SECRET, accessProbe, sandboxProbe, type Variant } from './access-fixtures.ts'
import { signInTeam, signInAccount, signUpAccount, systemContext } from '../testing/auth.ts'
import { testRuntime } from '../testing/runtime.ts'

/*
 * Every route against every kind of actor (decision 0019), in parts: `accessSweep(import.meta.url)` in each test file
 * (access.test.ts, access-2.test.ts…) checks every `parts`-th route, its file's part, so the parts run side by side,
 * each on a test database of its own; the parts are counted from the files (access-parts.ts). The first part also checks that the table and the app list the same routes, and the
 * checks that are not per route.
 *
 * Every route against every kind of actor (decision 0019). The real app (both roles, on a test database,
 * with core's fixture plugins) lists every route it serves; each is called as each actor of `ACTORS` and must answer
 * what `access-table.ts` says. A route missing from the table fails, so each new route is decided on purpose; a route
 * in the table that the app no longer serves fails too. Plugin routes are the fixture plugins' (their editor, token,
 * public and user routes, with the grants their manifests list), this test's own plugin's (a token route and a
 * webhook) and an untrusted plugin's, through the same wrapper the sandbox's plugins get (`untrustedPluginOf`).
 *
 * Each call carries what the actor's own client would send (the admin's origin for /api, the site's for the visitor
 * routes) and input that passes the route's schema (`INPUT`; an empty JSON body when the schema takes it), from an
 * address of its own (so no rate limit answers instead). Ids in paths are made up: a route that checks first refuses
 * before it looks for the row. Some routes are called again in another way, each a line `METHOD /path#variant` of its
 * own (`variantsOf`): on a second collection (`#pages`, which the custom role and the data tokens were not given), on
 * a real row made for that one call (`#real`), on a user's own note or another user's, with a valid webhook
 * signature, or with a real MCP call.
 */

/** The calling test file's part of the sweep (its `import.meta.url`), as a describe block of that file. */
export function accessSweep(file: string): void {
  const path = fileURLToPath(file)
  const part = accessPart(basename(path))
  const parts = accessParts(readdirSync(dirname(path)))
  describe(`every route against every kind of actor (decision 0019), part ${part + 1} of ${parts}`, () => {
    let test: TestDatabase
    let loaded: LoadedPlugins
    let runtime: Runtime
    let api: ReturnType<typeof createApp>
    /** The app on a real Node server, as in production (the MCP route needs Node's request and response). */
    let server: ServerType
    let origin: string
    const request = (path: string, init: RequestInit) => fetch(origin + path, { ...init, redirect: 'manual' })
    let scratch: string
    /** Each actor's credentials: a cookie or a bearer token. */
    const credentials = new Map<Actor, Record<string, string>>()
    let system: ServiceContext
    /** The sweep's user and another one, for the notes one may and may not delete. */
    let accountId: string
    let otherAccountId: string

    beforeAll(async () => {
      test = await createTestDatabase()
      scratch = mkdtempSync(join(tmpdir(), 'shade-access-'))
      writeFileSync(join(scratch, 'index.html'), '<!DOCTYPE html><html><head></head><body></body></html>')
      writeFileSync(join(scratch, '200.html'), '<!DOCTYPE html><html><head></head><body></body></html>')
      const plugins = await loadDevPlugins(['content-probe', 'account-probe', 'slot-probe'].map(name => `${fixtures}/${name}`))
      loaded = await loadEntryProbe(test.db, { plugins: [...plugins.map(({ plugin }) => plugin), accessProbe] })
      // The untrusted plugin joins as the runtime adds untrusted plugins, and is switched on with the others.
      setUntrustedPlugins([sandboxProbe])
      const names = [...loaded.plugins.map(plugin => plugin.name), sandboxProbe.name]
      setPluginSwitch(names, names)

      runtime = testRuntime({
        SHADE_API_URL: ADMIN,
        ADMIN_DIST: scratch,
        STORAGE_LOCAL_ROOT: join(scratch, 'uploads'),
        PLUGIN_PACKAGES_DIR: join(scratch, 'plugin-packages'),
        // The approval flow's routes are served too (decision 0007 point 6): only admins reach them.
        SHADE_PLUGIN_APPROVAL: 'true'
      }, { redis: memoryRedis() })
      Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE, adminFrames: async () => [], plugins: async () => loaded })
      Object.defineProperty(runtime, 'auth', { value: createTeamAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: ADMIN }) })
      Object.defineProperty(runtime, 'accountAuth', { value: createAccountAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: runtime.config.accountUrl, siteOrigin: async () => SITE, sendMail: async () => {} }) })
      api = createApp(runtime)
      origin = await new Promise<string>((resolve) => {
        server = serve({ fetch: api.fetch, port: 0, hostname: '127.0.0.1' }, info => resolve(`http://127.0.0.1:${info.port}`))
      })

      system = systemContext(test.db)
      // A custom role that may read media and the posts, nothing else (decision 0006).
      await createCustomRole(system, { key: 'media-reader', name: 'Media reader', grants: roleGrants({ actions: ['media.read', `collections.${POSTS}.read`] }) })
      const admin = await createTeamMember(system, { email: 'admin@example.test', name: 'Admin', role: 'admin', password: PASSWORD })
      await createTeamMember(system, { email: 'editor@example.test', name: 'Editor', role: 'editor', password: PASSWORD })
      const custom = await createTeamMember(system, { email: 'custom@example.test', name: 'Custom', role: 'editor', customRole: 'media-reader', password: PASSWORD })
      await createTeamMember(system, { email: 'sign-in@example.test', name: 'Signs in', role: 'editor', password: PASSWORD })
      const ai = await createTeamMember(system, { email: 'ai@example.test', name: 'Assistant', role: 'ai' })
      const formerAi = await createTeamMember(system, { email: 'former-ai@example.test', name: 'Former assistant', role: 'ai' })
      const token = async (kind: 'read' | 'build' | 'data' | 'mcp', accountId: string, grants: Record<string, 'read' | 'write'> = {}) =>
        ({ authorization: `Bearer ${(await createApiToken(system, { name: kind, kind, teamMemberId: accountId, grants })).raw}` })
      // The tokens of an admin, who holds the most a token can be given.
      credentials.set('read', await token('read', admin.id))
      credentials.set('build', await token('build', admin.id))
      credentials.set('data', await token('data', admin.id, { [POSTS]: 'write' }))
      // A data token that may only read the posts, and one whose owner's role may only read them (decision 0006).
      credentials.set('data-read', await token('data', admin.id, { [POSTS]: 'read' }))
      credentials.set('data-custom', await token('data', custom.id, { [POSTS]: 'write' }))
      credentials.set('mcp', await token('mcp', ai.id))
      // An MCP token whose owner is no longer an ai user (made an admin after the token was given).
      credentials.set('mcp-admin', await token('mcp', formerAi.id))
      await test.db.update(tables.teamMembers).set({ role: 'admin' }).where(eq(tables.teamMembers.id, formerAi.id))
      for (const actor of ['admin', 'editor', 'custom'] as const) credentials.set(actor, { cookie: await signIn(`${actor}@example.test`) })
      // An admin's automation token (decision 0006 point 12), made as an admin makes one, on the admin API: it may read
      // and upload media, read and edit the posts, and read the settings and the plugins, nothing else.
      const automation = await request('/api/tokens', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'origin': ADMIN, 'x-forwarded-for': nextAddress(), ...credentials.get('admin') },
        body: JSON.stringify({ name: 'automation', kind: 'automation', expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString(), actions: ['media.read', 'media.upload', `collections.${POSTS}.read`, `collections.${POSTS}.update`, 'settings.read', 'plugins.read'] })
      })
      expect(automation.status, await automation.clone().text()).toBe(201)
      credentials.set('automation', { authorization: `Bearer ${(await automation.json() as { raw: string }).raw}` })
      credentials.set('anonymous', {})
      await test.db.insert(tables.providerSettings).values({ name: 'accounts', settings: { enabled: true } })
      credentials.set('account', { cookie: await accountSignIn('vera@example.test') })
      await accountSignIn('olga@example.test')
      const idOf = async (email: string) => (await test.db.select({ id: tables.accounts.id }).from(tables.accounts).where(eq(tables.accounts.email, email)))[0]!.id
      accountId = await idOf('vera@example.test')
      otherAccountId = await idOf('olga@example.test')
      // The webhook's signing secret, set as an admin sets it (stored sealed).
      const settings = await request('/api/plugins/catalog/access-probe/settings', { method: 'PUT', headers: { 'content-type': 'application/json', 'origin': ADMIN, 'x-forwarded-for': nextAddress(), ...credentials.get('admin') }, body: JSON.stringify({ values: { signing: WEBHOOK_SECRET } }) })
      expect(settings.status, await settings.clone().text()).toBe(200)
    })
    afterAll(async () => {
      setUntrustedPlugins([])
      resetEntryProbe()
      await new Promise(resolve => server ? server.close(resolve) : resolve(undefined))
      await runtime?.close().catch(() => {})
      await test?.drop()
      if (scratch) rmSync(scratch, { recursive: true, force: true })
    })

    let address = 0
    /** An address of its own for every request: 2001:db8:<n>::1, each in a /64 of its own. */
    const nextAddress = () => `2001:db8:${(++address).toString(16)}::1`
    const signIn = (email: string) => signInTeam(request, email, { 'origin': ADMIN, 'x-forwarded-for': nextAddress() })
    const accountSignIn = async (email: string) => (await signUpAccount(request, test.db, email, { 'origin': SITE, 'x-forwarded-for': nextAddress() }, 'Visitor')).cookie
    const accountSignInAgain = async (email: string) => signInAccount(request, email, { 'origin': SITE, 'x-forwarded-for': nextAddress() })

    let seeded = 0
    /** A post of its own, saved by the system, for a row made for one call. */
    const seedPost = async () => (await createEntry(system, POSTS, { data: { title: `Seeded ${++seeded}`, slug: `seeded-${seeded}` } })).id
    const seedNote = async (owner: string) => (await test.db.insert(accountProbeNotes).values({ accountId: owner, text: 'Seeded' }).returning())[0]!.id

    /**
   * The variants of a route, made for each call: a real review request or schedule (one each call: approving one
   * decides it), a note of the sweep's user or another's, a signed webhook, a real MCP call.
   */
    function variantsOf(route: string): Record<string, () => Promise<Variant>> {
      const variants: Record<string, () => Promise<Variant>> = {}
      if (onCollection(route)) variants.pages = async () => ({ params: { slug: PAGES }, onPages: true })
      const review = async () => ({ params: { id: (await submitForReview(system, { collection: POSTS, id: await seedPost() })).id } })
      if (['POST /api/reviews/:id/approve', 'POST /api/reviews/:id/send-back', 'POST /api/reviews/:id/withdraw'].includes(route)) variants.real = review
      if (route === 'POST /api/schedules/:id/cancel') {
        variants.real = async () => ({ params: { id: (await createSchedule(system, { target: { type: 'entry', collection: POSTS, id: await seedPost() }, action: 'publish', date: IN_A_MONTH, time: '12:00' })).id } })
      }
      if (route === 'DELETE /api/v1/account/account-probe/notes/:id') {
        variants.own = async () => ({ params: { id: await seedNote(accountId) } })
        variants.other = async () => ({ params: { id: await seedNote(otherAccountId) } })
      }
      if (route === 'POST /api/v1/account/access-probe/hook') {
        const body = JSON.stringify(INPUT[route]!.body)
        variants.signed = async () => ({ headers: { [WEBHOOK_HEADER]: `sha256=${createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex')}` } })
      }
      if (route === 'POST /api/mcp') variants.tools = async () => ({ body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} } })
      return variants
    }

    /** Every route the app serves, as `METHOD /path`: the plugins' dispatchers stand for each route of each plugin. */
    function servedRoutes(app: ReturnType<typeof createApp>, withVariants = false): string[] {
      const served = new Set<string>()
      for (const { method, path } of app.routes) {
      // Middleware; any other route for every method stays `ALL /path`, a route with no line.
        if (method === 'ALL' && MIDDLEWARE.has(path)) continue
        const dispatcher = /^(\/api\/plugins|\/api\/v1\/account)\/:name\/\*$/.exec(path)
        if (dispatcher) {
          for (const { plugin, route } of loaded.routes.values()) {
            if (route.method === method) served.add(`${method} ${dispatcher[1]}/${plugin}${route.path}`)
          }
          continue
        }
        served.add(`${method} ${path}`)
      }
      const routes = [...served]
      if (withVariants) routes.push(...routes.flatMap(route => Object.keys(variantsOf(route)).map(label => `${route}#${label}`)))
      return routes.sort()
    }

    /** Why each refused or failed call answered as it did, for the record. */
    const reasons = new Map<string, string>()

    async function call(route: string, actor: Actor, send = request): Promise<number> {
      const [base, label] = route.split('#') as [string, string | undefined]
      const [method, pattern] = base.split(' ') as [string, string]
      const variant = label ? await variantsOf(base)[label]!() : {}
      let input = INPUT[base] ?? {}
      if (variant.onPages) input = JSON.parse(JSON.stringify(input).replaceAll(POSTS, PAGES)) as typeof input
      const path = concrete(pattern, variant.params) + (input.query ? `?${new URLSearchParams(input.query)}` : '')
      const headers: Record<string, string> = { 'x-forwarded-for': nextAddress(), ...credentials.get(actor), ...variant.headers }
      headers.origin = path.startsWith('/api/v1/account') ? SITE : ADMIN
      // What an MCP client accepts (Streamable HTTP): without it the transport refuses before any tool is reached.
      if (path === '/api/mcp') headers.accept = 'application/json, text/event-stream'
      let body: string | FormData | undefined
      if (input.file) {
        body = new FormData()
        body.append('file', new Blob([PIXEL], { type: 'image/png' }), 'pixel.png')
      } else if (['POST', 'PUT', 'PATCH'].includes(method)) {
        body = JSON.stringify(variant.body ?? (typeof input.body === 'function' ? input.body(actor) : input.body) ?? {})
        headers['content-type'] = 'application/json'
      }
      const response = await send(path, { method, headers, ...(body ? { body } : {}) })
      if (response.status >= 400) reasons.set(`${route} ${actor}`, (await response.text()).slice(0, 160))
      // Signing out ends the session: sign in again for the routes after it.
      if (base === 'POST /api/auth/logout' && (actor === 'admin' || actor === 'editor' || actor === 'custom')) credentials.set(actor, { cookie: await signIn(`${actor}@example.test`) })
      if (base === 'POST /api/v1/account/sign-out' && actor === 'account') credentials.set(actor, { cookie: await accountSignInAgain('vera@example.test') })
      return response.status
    }

    it('answers every route as the table says, for every actor', async () => {
      const all = servedRoutes(api, true)
      const routes = all.filter((_, index) => index % parts === part)
      const observed: Record<string, Record<Actor, number>> = {}
      for (const route of routes) {
        observed[route] = {} as Record<Actor, number>
        for (const actor of ACTORS) observed[route][actor] = await call(route, actor)
      }
      // What each part saw, one file per part (`<path>.1`, `<path>.2`…), for writing the table after a change.
      if (process.env.SHADE_ACCESS_RECORD) {
        const width = Math.max(...routes.map(route => route.length)) + 2
        const lines = routes.map(route => route.padEnd(width) + ACTORS.map(actor => String(observed[route]![actor]).padEnd(actor.length + 1)).join('').trimEnd())
        writeFileSync(`${process.env.SHADE_ACCESS_RECORD}.${part + 1}`, `${'route'.padEnd(width)}${ACTORS.join(' ')}\n${lines.join('\n')}\n\n${[...reasons].map(([key, text]) => `${key}: ${text}`).join('\n')}\n`)
      }
      if (part === 0) {
        const missing = all.filter(route => !ACCESS[route])
        const gone = Object.keys(ACCESS).filter(route => !all.includes(route))
        expect(missing, 'routes the app serves with no line in apps/api/src/routes/access-table.ts').toEqual([])
        expect(gone, 'lines in apps/api/src/routes/access-table.ts for routes the app no longer serves').toEqual([])
      }
      // A route missing from the table fails in the first part; the other parts leave it to that one.
      const wrong = routes.filter(route => ACCESS[route]).flatMap(route => ACTORS.filter(actor => observed[route]![actor] !== ACCESS[route]![actor])
        .map(actor => `${route} as ${actor}: ${observed[route]![actor]}, the table says ${ACCESS[route]![actor]}`))
      expect(wrong).toEqual([])
    }, 600_000)

    it.runIf(part === 0)('passes the caller to an uploaded plugin on its session routes only (decision 0007)', async () => {
      passed.length = 0
      const headers = { 'x-forwarded-for': nextAddress(), 'content-type': 'application/json', ...credentials.get('admin') }
      expect((await request('/api/v1/account/sandbox-probe/open', { headers: { ...headers, origin: SITE } })).status).toBe(200)
      expect((await request('/api/plugins/sandbox-probe/editors', { method: 'POST', headers: { ...headers, origin: ADMIN }, body: '{}' })).status).toBe(200)
      expect(passed.map(({ path, actor }) => ({ path, role: actor?.role ?? null }))).toEqual([{ path: '/open', role: null }, { path: '/editors', role: 'admin' }])
    })

    it.runIf(part === 0)('takes an automation token or a session on the admin API, never both, and never mixes them up (decision 0006 point 12)', async () => {
      const get = (path: string, headers: Record<string, string>) => request(path, { headers: { 'x-forwarded-for': nextAddress(), ...headers } })
      const automation = credentials.get('automation')!
      const admin = credentials.get('admin')!
      expect((await get('/api/settings', automation)).status).toBe(200)
      expect((await get('/api/settings', admin)).status).toBe(200)
      // Both at once: refused, whichever would have been allowed alone.
      expect((await get('/api/settings', { ...automation, ...admin })).status).toBe(401)
      // A request with an Authorization header is a token's: the admin's cookie beside a wrong one never counts.
      expect((await get('/api/settings', { ...admin, authorization: 'Bearer shd_not-a-token' })).status).toBe(401)
      expect((await get('/api/settings', { ...admin, authorization: 'Basic YWRtaW46eA==' })).status).toBe(401)
      // Only an automation token: the admin's read and data tokens are not.
      expect((await get('/api/settings', credentials.get('read')!)).status).toBe(401)
      expect((await get('/api/settings', credentials.get('data')!)).status).toBe(401)
      // A session-only route refuses any Authorization header, even beside a valid session.
      expect((await get('/api/auth/me', { ...admin, ...automation })).status).toBe(401)
      expect((await get('/api/team', { ...admin, authorization: 'Bearer x' })).status).toBe(401)
      // The same-origin check still runs before either: a change sent from another site is refused.
      const upload = (origin: string) => {
        const body = new FormData()
        body.append('file', new Blob([PIXEL], { type: 'image/png' }), 'automation.png')
        return request('/api/media', { method: 'POST', headers: { 'x-forwarded-for': nextAddress(), origin, ...automation }, body })
      }
      expect((await upload('https://elsewhere.example.test')).status).toBe(403)
      expect((await upload(ADMIN)).status).toBe(201)
      // What it does is its owner's, through the API: the admin, by id (the sweep's profile call may have renamed them).
      const [entry] = (await listAudit(system, { action: 'media.upload' })).items
      const [owner] = await test.db.select({ id: tables.teamMembers.id }).from(tables.teamMembers).where(eq(tables.teamMembers.email, 'admin@example.test'))
      expect(entry).toMatchObject({ actorId: owner!.id, via: 'api' })
    })

    it.runIf(part === 0)('lists every route of the OpenAPI document among the routes it checks (decision 0004)', () => {
      const routes = new Set(servedRoutes(api))
      const document = apiDocument(runtime.config, loaded.plugins) as { paths: Record<string, Record<string, unknown>> }
      const described = Object.entries(document.paths).flatMap(([path, methods]) =>
        Object.keys(methods).map(method => `${method.toUpperCase()} ${path.replace(/\{([^}]+)\}/g, ':$1')}`))
      expect(described.length).toBeGreaterThan(10)
      expect(described.filter(route => !routes.has(route))).toEqual([])
    })

    it.runIf(part === 0)('serves none of the admin role\'s routes on the public role (decision 0002)', () => {
      const publicRuntime = testRuntime({ SHADE_API_ROLE: 'public' })
      Object.assign(publicRuntime, { plugins: async () => loaded })
      const served = servedRoutes(createApp(publicRuntime))
      expect(served.filter(route => !/^[A-Z]+ (\/health|\/\.well-known\/security\.txt|\/api\/v1\/openapi\.json|\/api\/v1\/(account|content)(\/|$))/.test(route))).toEqual([])
    })

    it.runIf(part === 0)('serves the content API on the public role to read tokens only, as the admin role serves it to them (decision 0002 point 3)', async () => {
      const publicRuntime = testRuntime({ SHADE_API_ROLE: 'public', SHADE_API_URL: ADMIN, STORAGE_LOCAL_ROOT: join(scratch, 'uploads'), PLUGIN_PACKAGES_DIR: join(scratch, 'plugin-packages') }, { redis: memoryRedis() })
      Object.assign(publicRuntime, { db: test.db, siteOrigin: async () => SITE, plugins: async () => loaded })
      const publicApp = createApp(publicRuntime)
      const content = (routes: string[]) => routes.filter(route => route.includes(' /api/v1/content'))
      const routes = content(servedRoutes(publicApp, true))
      // All of the admin's content API but the build's own route.
      expect(routes).toEqual(content(servedRoutes(api, true)).filter(route => route !== 'GET /api/v1/content/plugin-sites'))
      const publicServer = await new Promise<{ server: ServerType, origin: string }>((resolve) => {
        const started = serve({ fetch: publicApp.fetch, port: 0, hostname: '127.0.0.1' }, info => resolve({ server: started, origin: `http://127.0.0.1:${info.port}` }))
      })
      try {
        const send = (path: string, init: RequestInit) => fetch(publicServer.origin + path, { ...init, redirect: 'manual' })
        const wrong: string[] = []
        for (const route of routes) {
          for (const actor of ACTORS) {
            const expected = actor === 'read' ? ACCESS[route]!.read : 401
            const status = await call(route, actor, send)
            if (status !== expected) wrong.push(`${route} as ${actor}: ${status}, expected ${expected}`)
          }
        }
        expect(wrong).toEqual([])
      } finally {
        await new Promise(resolve => publicServer.server.close(resolve))
        await publicRuntime.close().catch(() => {})
      }
    }, 120_000)
  })
}

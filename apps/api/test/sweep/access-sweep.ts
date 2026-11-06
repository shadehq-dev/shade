import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as tables from '@shadestack/core/tables'
import {
  assertCan,
  createApiToken,
  createCustomRole,
  createTeamAuth,
  createEntry,
  createSchedule,
  createTeamMember,
  createUserAuth,
  listAudit,
  noopHooks,
  submitForReview,
  SYSTEM_ACTOR_ID,
  untrustedPluginOf,
  type SandboxRouteRequest,
  type ServiceContext
} from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { definePlugin, loadDevPlugins, setPluginSwitch, setUntrustedPlugins, type LoadedPlugins } from '@shadestack/core/plugins'
import { serve, type ServerType } from '@hono/node-server'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// The collections with tables beside forms (decision 0013: the built-in collections are forms only): the entry-probe fixture's.
import { loadEntryProbe, PAGES, POSTS, resetEntryProbe } from '../../../../shade/test/testing/fixtures/plugins/entry-probe/testing'
import { userProbeNotes } from '../../../../shade/test/testing/fixtures/plugins/user-probe/server/notes.sql'
import { createApp } from '../../src/bootstrap/app'
import { createRuntime, type Runtime } from '../../src/bootstrap/runtime'
import { memoryRedis } from '../testing/redis'
import { loadConfig } from '../../src/config'
import { apiDocument } from '../../src/http/openapi'
import { ACCESS, ACTORS, type Actor } from './access-table'

/*
 * Every route against every kind of actor (decision 0019), in parts: `accessSweep(part, parts)` checks every
 * `parts`-th route, so the parts run side by side, one per test file (access.test.ts, access-2.test.ts…), each on a
 * test database of its own. The first part also checks that the table and the app list the same routes, and the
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

const SITE = 'https://www.example.test'
const ADMIN = 'http://localhost:3000'
const fixtures = fileURLToPath(new URL('../../../../shade/test/testing/fixtures/plugins', import.meta.url))
const ID = '00000000-0000-4000-8000-00000000c0de'
const PASSWORD = 'a-long-enough-password'
const WEBHOOK_SECRET = 'the-access-probe-signing-secret'
const WEBHOOK_HEADER = 'x-access-probe-signature'
/** A day a schedule may be set for (within a year). */
const IN_A_MONTH = new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString().slice(0, 10)

/** A plugin of this test's own: an editor route that needs its permission, a token route, and a signed webhook. */
const accessProbe = definePlugin({
  name: 'access-probe',
  version: '1.0.0',
  description: 'Test only',
  permissions: { actions: ['access-probe.read'] as never },
  settings: { fields: [{ kind: 'text', name: 'signing', label: 'Signing secret' }] as never, secrets: ['signing'] },
  server: {
    routes: [
      { method: 'GET', path: '/editors', handler: async (ctx) => {
        assertCan(ctx.actor, 'access-probe.read' as never)
        return { ok: true }
      } },
      { method: 'GET', path: '/build', auth: 'token', handler: async (ctx) => {
        assertCan(ctx.actor, 'access-probe.read' as never)
        return { ok: true }
      } },
      { method: 'POST', path: '/hook', auth: 'public', rateLimit: { limit: 1000, windowMs: 60_000, key: 'ip' }, webhook: { header: WEBHOOK_HEADER, secret: 'signing' }, handler: async () => ({ ok: true }) }
    ]
  }
})

/** What the untrusted plugin's routes passed to the sandbox, for the check that only a session route names its caller. */
const passed: SandboxRouteRequest[] = []
/** An untrusted plugin (decision 0007) whose sandbox answers every route, recording what it was given. */
const sandboxProbe = untrustedPluginOf({
  name: 'sandbox-probe',
  version: '1.0.0',
  createdAt: new Date(),
  manifest: {
    format: 1,
    name: 'sandbox-probe',
    version: '1.0.0',
    description: 'Test only',
    capabilities: { http: {} },
    routes: [
      { method: 'GET', path: '/open', auth: 'public', rateLimit: { limit: 1000, windowMs: 60_000 } },
      { method: 'POST', path: '/editors', auth: 'session' }
    ],
    hooks: [],
    adminPages: [],
    code: 'export default {}'
  } as never
}, {
  route: async (_plugin, request) => {
    passed.push(request)
    return Response.json({ ok: true })
  },
  hook: async () => {},
  health: async () => ({ ok: true })
})

/** What each path parameter is called with. */
const PARAMS: Record<string, string> = {
  id: ID,
  versionId: ID,
  itemId: ID,
  submission: ID,
  delivery: ID,
  membership: ID,
  plugin: 'no-such-plugin',
  capability: 'kv',
  process: 'no-such-process',
  name: 'no-such-plugin',
  version: '1.0.0',
  // Not the custom role the `custom` actor has, which a DELETE would remove.
  key: 'no-such-role',
  slug: POSTS,
  idOrSlug: 'no-such-entry',
  collection: 'lucide.json'
}

/** One transparent pixel, for the routes that take an uploaded file. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')
const WRONG_PASSWORD = 'not-the-password'

/**
 * What a route is called with when an empty body or no query would be refused before its permission check (the
 * controllers parse their input first, as routes stay thin): input that passes the route's schema, so the service's
 * own check answers. It stays harmless where an actor is allowed: wrong passwords, made-up ids, nobody's address.
 */
const INPUT: Record<string, { body?: unknown | ((actor: Actor) => unknown), query?: Record<string, string>, file?: true }> = {
  'PUT /api/account/profile': { body: { name: 'Swept' } },
  'POST /api/account/email': { body: { email: 'changed@example.test', currentPassword: WRONG_PASSWORD } },
  'POST /api/account/password': { body: { currentPassword: WRONG_PASSWORD, newPassword: 'another-long-password' } },
  'POST /api/account/two-factor/confirm': { body: { code: '000000' } },
  'POST /api/account/two-factor/disable': { body: { password: WRONG_PASSWORD } },
  'POST /api/account/two-factor/start': { body: { password: WRONG_PASSWORD } },
  'POST /api/ai-changes/:versionId/revert': { query: { collection: POSTS } },
  'POST /api/auth/confirm-email': { body: { token: 'x'.repeat(32) } },
  // An address per actor: three links an hour per address.
  'POST /api/auth/forgot-password': { body: (actor: Actor) => ({ email: `nobody-${actor}@example.test` }) },
  // An account of its own, so signing in here never touches the actors' sessions.
  'POST /api/auth/login': { body: { email: 'sign-in@example.test', password: PASSWORD } },
  'POST /api/auth/reset-password': { body: { token: 'x'.repeat(32), newPassword: 'another-long-password' } },
  'POST /api/auth/two-factor': { body: { code: '000000' } },
  'POST /api/collections/:slug': { body: { data: {} } },
  'PUT /api/collections/:slug/:id': { body: { data: {}, baseVersionId: null } },
  'POST /api/collections/:slug/:id/versions/:versionId/restore': { body: { baseVersionId: null } },
  'POST /api/email/test': { body: { to: 'nobody@example.test' } },
  'PUT /api/email/settings': { body: { driver: 'smtp', fromName: 'Sweep', fromAddress: 'sweep@example.test', smtp: { host: '', port: 587, secure: false, username: '' } } },
  'POST /api/errors/plugin-parts': { body: { plugin: 'slot-probe', part: 'widget', id: 'sweep', message: 'Swept', path: '/' } },
  'PUT /api/errors/:id/resolved': { body: { resolved: true } },
  'PATCH /api/errors/alert-rules': { body: { rules: {} } },
  'POST /api/forms/:id/plugins': { body: { plugin: 'no-such-plugin' } },
  'POST /api/forms/:id/submissions/:submission/resend': { body: { plugin: 'no-such-plugin' } },
  'PUT /api/forms/:id/submissions/:submission/read': { body: { read: true } },
  'POST /api/frontends': { body: { name: 'Sweep', address: 'https://sweep.example.test' } },
  // Not the POST's frontend: the parts run in any order, so the answer must not depend on whether it exists yet.
  'PUT /api/frontends/:id': { body: { name: 'Sweep edited', address: 'https://sweep-edited.example.test' } },
  'POST /api/media': { file: true },
  'POST /api/media/:id/crop': { body: { x: 0, y: 0, width: 1, height: 1 } },
  'POST /api/media/:id/replace': { file: true },
  'PUT /api/payments/settings': { body: { provider: 'mollie', mollieApiKey: null } },
  'POST /api/plugins/approvals': { body: { file: 'not a package' } },
  'POST /api/plugins/approvals/:name/approve': { body: { hash: 'a'.repeat(64), ticket: 'not a ticket', confirm: 'another-name', acknowledged: [] } },
  'POST /api/plugins/approvals/reauthenticate': { body: { name: 'no-such-plugin', hash: 'a'.repeat(64), password: 'not the password', code: '123456' } },
  'PUT /api/plugins/capabilities/:name/:capability': { body: { on: true } },
  'PUT /api/plugins/catalog/:name/enabled': { body: { enabled: true } },
  'PUT /api/plugins/catalog/:name/settings': { body: { values: {} } },
  'POST /api/plugins/catalog/:name/uninstall': { body: { confirm: 'no-such-plugin' } },
  'POST /api/plugins/packages': { body: { file: 'not a package', acceptTrusted: true } },
  'POST /api/plugins/packages/check': { body: { file: 'not a package' } },
  'POST /api/plugins/uploads': { body: { file: 'not a plugin', confirm: 'no-such-plugin' } },
  'POST /api/plugins/uploads/check': { body: { file: 'not a plugin' } },
  'POST /api/plugins/uploads/:name/remove': { body: { confirm: 'no-such-plugin' } },
  'PUT /api/plugins/uploads/:name/pages/:slug': { body: { values: {} } },
  'PUT /api/plugins/uploads/settings': { body: { allowUntrusted: false } },
  'POST /api/privacy/erase': { body: { email: 'nobody@example.test' } },
  'POST /api/privacy/find': { body: { email: 'nobody@example.test' } },
  'POST /api/releases': { body: { name: 'Sweep' } },
  'PUT /api/releases/:id': { body: { name: 'Sweep' } },
  'GET /api/releases/for': { query: { collection: POSTS, id: ID } },
  'POST /api/releases/:id/items': { body: { collection: POSTS, id: ID } },
  'PATCH /api/retention': { body: { days: {} } },
  'GET /api/reviews/for': { query: { collection: POSTS, id: ID } },
  'POST /api/reviews': { body: { collection: POSTS, id: ID } },
  'POST /api/reviews/:id/send-back': { body: { comment: 'Not yet' } },
  'POST /api/roles': { body: { key: 'swept-role', name: 'Swept', actions: [] } },
  'PUT /api/roles/:key': { body: { name: 'Swept', actions: [] } },
  'POST /api/services': { body: { declaration: 'not a declaration' } },
  'POST /api/services/:name/approve': { body: { confirm: 'another-name', password: WRONG_PASSWORD, code: '123456' } },
  'GET /api/schedules': { query: { type: 'entry', collection: POSTS, id: ID } },
  'POST /api/schedules': { body: { target: { type: 'entry', collection: POSTS, id: ID }, action: 'publish', date: '2030-01-01', time: '12:00' } },
  'POST /api/tokens': { body: { name: 'Swept', kind: 'read' } },
  'POST /api/team': { body: { email: 'new@example.test', name: 'New', role: 'editor', password: PASSWORD } },
  'POST /api/users/:id/roles': { body: { role: 'no-such.role' } },
  // An event no plugin sends: refused after the permission check.
  'POST /api/webhooks': { body: { url: 'https://hooks.example.test/in', events: ['nobody.sends.this'] } },
  'PUT /api/webhooks/:id': { body: { url: 'https://hooks.example.test/in', events: ['nobody.sends.this'] } },
  // User accounts stay on: the user actor needs them.
  'PUT /api/users/settings': { body: { enabled: true } },
  'PUT /api/account/locale': { body: { locale: 'en' } },
  'GET /api/v1/content/media': { query: { ids: ID } },
  'POST /api/v1/data/collections/:slug': { body: { data: {} } },
  'PUT /api/v1/data/collections/:slug/:id': { body: { data: {}, baseVersionId: null } },
  'POST /api/v1/user/access-probe/hook': { body: { event: 'swept' } },
  'POST /api/v1/user/content-probe/posts': { body: { title: 'From the sweep' } },
  'POST /api/v1/user/errors': { body: { message: 'Swept', path: '/' } },
  'POST /api/v1/user/forms/:id/submit': { body: { values: {} } },
  'POST /api/v1/user/user-probe/notes': { body: { text: 'From the sweep' } }
}

/**
 * The routes registered for every method that are middleware (`app.use`), not handlers: the sweep skips them. A
 * handler registered with `.all()` is not among them: it is listed as `ALL /path` and fails the sweep as a route with no
 * line, until it is registered for the methods it serves (each then swept), or shown to be middleware and added here.
 */
const MIDDLEWARE = new Set(['/*', '/api/v1/user/*'])

/** The routes that read a collection from their path (`:slug`) or their input: called again on the pages. */
const onCollection = (route: string) =>
  /^[A-Z]+ (\/api\/collections|\/api\/v1\/data\/collections|\/api\/v1\/content\/collections)\/:slug(\/|$)/.test(route) || JSON.stringify(INPUT[route] ?? {}).includes(POSTS)

/** A way of calling a route again: its own line `METHOD /path#label`. */
interface Variant {
  params?: Record<string, string>
  headers?: Record<string, string>
  body?: unknown
  /** INPUT with the posts replaced by the pages. */
  onPages?: true
}

/** The concrete path a route pattern is called at. */
function concrete(pattern: string, params: Record<string, string> = {}): string {
  return pattern
    .replace(/:([A-Za-z]+)/g, (_, name: string) => {
      const value = params[name] ?? PARAMS[name]
      if (!value) throw new Error(`No value for :${name} in ${pattern}`)
      return value
    })
    .replace(/\/\*$/, '/sweep')
}

/** How many parts the sweep runs in: one test file each. */
export const ACCESS_PARTS = 4

/** Part `part` (from 0) of `parts` of the sweep, as a describe block of the calling test file. */
export function accessSweep(part: number, parts = ACCESS_PARTS): void {
  describe.skipIf(!TEST_DATABASE_URL)(`every route against every kind of actor (decision 0019), part ${part + 1} of ${parts}`, () => {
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
    let userId: string
    let otherUserId: string

    beforeAll(async () => {
      test = await createTestDatabase()
      scratch = mkdtempSync(join(tmpdir(), 'shade-access-'))
      writeFileSync(join(scratch, 'index.html'), '<!DOCTYPE html><html><head></head><body></body></html>')
      writeFileSync(join(scratch, '200.html'), '<!DOCTYPE html><html><head></head><body></body></html>')
      const plugins = await loadDevPlugins(['content-probe', 'user-probe', 'slot-probe'].map(name => `${fixtures}/${name}`))
      loaded = await loadEntryProbe(test.db, { plugins: [...plugins.map(({ plugin }) => plugin), accessProbe] })
      // The untrusted plugin joins as the runtime adds untrusted plugins, and is switched on with the others.
      setUntrustedPlugins([sandboxProbe])
      const names = [...loaded.plugins.map(plugin => plugin.name), sandboxProbe.name]
      setPluginSwitch(names, names)

      runtime = createRuntime(loadConfig({
        DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test',
        APP_SECRET: 'x'.repeat(32),
        REDIS_URL: 'redis://:test@127.0.0.1:1',
        SHADE_API_URL: ADMIN,
        ADMIN_DIST: scratch,
        STORAGE_LOCAL_ROOT: join(scratch, 'uploads'),
        PLUGIN_PACKAGES_DIR: join(scratch, 'plugin-packages'),
        // The approval flow's routes are served too (decision 0007 point 6): only admins reach them.
        SHADE_PLUGIN_APPROVAL: 'true'
      }), { redis: memoryRedis() })
      Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE, adminFrames: async () => [], plugins: async () => loaded })
      Object.defineProperty(runtime, 'auth', { value: createTeamAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: ADMIN }) })
      Object.defineProperty(runtime, 'userAuth', { value: createUserAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: runtime.config.userUrl, siteOrigin: async () => SITE, sendMail: async () => {} }) })
      api = createApp(runtime)
      origin = await new Promise<string>((resolve) => {
        server = serve({ fetch: api.fetch, port: 0, hostname: '127.0.0.1' }, info => resolve(`http://127.0.0.1:${info.port}`))
      })

      system = { db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli', hooks: noopHooks, rebuild: { request: () => {}, flush: async () => {} } } as unknown as ServiceContext
      // A custom role that may read media and the posts, nothing else (decision 0006).
      await createCustomRole(system, { key: 'media-reader', name: 'Media reader', actions: ['media.read', `collections.${POSTS}.read`] })
      const admin = await createTeamMember(system, { email: 'admin@example.test', name: 'Admin', role: 'admin', password: PASSWORD })
      await createTeamMember(system, { email: 'editor@example.test', name: 'Editor', role: 'editor', password: PASSWORD })
      const custom = await createTeamMember(system, { email: 'custom@example.test', name: 'Custom', role: 'editor', customRole: 'media-reader', password: PASSWORD })
      await createTeamMember(system, { email: 'sign-in@example.test', name: 'Signs in', role: 'editor', password: PASSWORD })
      const ai = await createTeamMember(system, { email: 'ai@example.test', name: 'Assistant', role: 'ai' })
      const formerAi = await createTeamMember(system, { email: 'former-ai@example.test', name: 'Former assistant', role: 'ai' })
      const token = async (kind: 'read' | 'build' | 'data' | 'mcp', userId: string, grants: Record<string, 'read' | 'write'> = {}) =>
        ({ authorization: `Bearer ${(await createApiToken(system, { name: kind, kind, userId, grants })).raw}` })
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
      await test.db.insert(tables.capabilitySettings).values({ name: 'user-accounts', settings: { enabled: true } })
      credentials.set('user', { cookie: await userSignIn('vera@example.test') })
      await userSignIn('olga@example.test')
      const idOf = async (email: string) => (await test.db.select({ id: tables.users.id }).from(tables.users).where(eq(tables.users.email, email)))[0]!.id
      userId = await idOf('vera@example.test')
      otherUserId = await idOf('olga@example.test')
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
    const cookiesOf = (response: Response) => response.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ')

    async function signIn(email: string): Promise<string> {
      const response = await request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'origin': ADMIN, 'x-forwarded-for': nextAddress() }, body: JSON.stringify({ email, password: PASSWORD }) })
      expect(response.status, `signing in ${email}`).toBe(200)
      return cookiesOf(response)
    }

    async function userSignIn(email: string): Promise<string> {
      const headers = { 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': nextAddress() }
      const body = JSON.stringify({ name: 'Visitor', email, password: PASSWORD })
      expect((await request('/api/v1/user/auth/sign-up/email', { method: 'POST', headers, body })).ok).toBe(true)
      await test.db.update(tables.users).set({ emailVerified: true }).where(eq(tables.users.email, email))
      const response = await request('/api/v1/user/auth/sign-in/email', { method: 'POST', headers, body: JSON.stringify({ email, password: PASSWORD }) })
      expect(response.ok).toBe(true)
      return cookiesOf(response)
    }

    let seeded = 0
    /** A post of its own, saved by the system, for a row made for one call. */
    const seedPost = async () => (await createEntry(system, POSTS, { data: { title: `Seeded ${++seeded}`, slug: `seeded-${seeded}` } })).id
    const seedNote = async (owner: string) => (await test.db.insert(userProbeNotes).values({ userId: owner, text: 'Seeded' }).returning())[0]!.id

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
      if (route === 'DELETE /api/v1/user/user-probe/notes/:id') {
        variants.own = async () => ({ params: { id: await seedNote(userId) } })
        variants.other = async () => ({ params: { id: await seedNote(otherUserId) } })
      }
      if (route === 'POST /api/v1/user/access-probe/hook') {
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
        const dispatcher = /^(\/api\/plugins|\/api\/v1\/user)\/:name\/\*$/.exec(path)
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

    async function call(route: string, actor: Actor): Promise<number> {
      const [base, label] = route.split('#') as [string, string | undefined]
      const [method, pattern] = base.split(' ') as [string, string]
      const variant = label ? await variantsOf(base)[label]!() : {}
      let input = INPUT[base] ?? {}
      if (variant.onPages) input = JSON.parse(JSON.stringify(input).replaceAll(POSTS, PAGES)) as typeof input
      const path = concrete(pattern, variant.params) + (input.query ? `?${new URLSearchParams(input.query)}` : '')
      const headers: Record<string, string> = { 'x-forwarded-for': nextAddress(), ...credentials.get(actor), ...variant.headers }
      headers.origin = path.startsWith('/api/v1/user') ? SITE : ADMIN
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
      const response = await request(path, { method, headers, ...(body ? { body } : {}) })
      if (response.status >= 400) reasons.set(`${route} ${actor}`, (await response.text()).slice(0, 160))
      // Signing out ends the session: sign in again for the routes after it.
      if (base === 'POST /api/auth/logout' && (actor === 'admin' || actor === 'editor' || actor === 'custom')) credentials.set(actor, { cookie: await signIn(`${actor}@example.test`) })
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
      expect((await request('/api/v1/user/sandbox-probe/open', { headers: { ...headers, origin: SITE } })).status).toBe(200)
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
      // What it does is its owner's, through the API.
      const [entry] = (await listAudit(system, { action: 'media.upload' })).items
      expect(entry).toMatchObject({ actorName: 'Admin', via: 'api' })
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
      const publicRuntime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1', SHADE_API_ROLE: 'public' }))
      Object.assign(publicRuntime, { plugins: async () => loaded })
      const served = servedRoutes(createApp(publicRuntime))
      expect(served.filter(route => !/^[A-Z]+ (\/health|\/\.well-known\/security\.txt|\/api\/v1\/openapi\.json|\/api\/v1\/user(\/|$))/.test(route))).toEqual([])
    })
  })
}

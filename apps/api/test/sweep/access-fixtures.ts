import { fileURLToPath } from 'node:url'
import { untrustedModuleOf, type SandboxRouteRequest } from '@shadestack/core/services'
import { assertCan, defineModule } from '@shadestack/core/testing'
// The collections with tables beside core's (core has no built-in collections since decision 0002 point 3): the entry-probe fixture's.
import { POSTS } from '../../../../shade/test/testing/fixtures/modules/entry-probe/testing.ts'
import type { Actor } from './access-table.ts'
import { TEST_PASSWORD as PASSWORD } from '../testing/auth.ts'

/*
 * What the route sweep (access-sweep.ts) calls the routes with: its own fixture modules (a trusted one with an editor
 * route, a token route and a signed webhook, and an untrusted one), the values of the path parameters and `INPUT`, the
 * input that passes each route's schema.
 */

export const SITE = 'https://www.example.test'
export const ADMIN = 'http://localhost:3000'
export const fixtures = fileURLToPath(new URL('../../../../shade/test/testing/fixtures/modules', import.meta.url))
export const ID = '00000000-0000-4000-8000-00000000c0de'
export { PASSWORD }
export const WEBHOOK_SECRET = 'the-access-probe-signing-secret'
export const WEBHOOK_HEADER = 'x-access-probe-signature'

/** A module of this test's own: an editor route that needs its permission, a token route, and a signed webhook. */
export const accessProbe = defineModule({
  name: 'access-probe',
  version: '1.0.0',
  description: 'Test only',
  permissions: { actions: { 'access-probe.read': [] } as never },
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
      { method: 'POST', path: '/hook', auth: 'public', rateLimit: { limit: 1000, windowMs: 60_000, key: 'ip' }, webhook: { scheme: 'hmac', header: WEBHOOK_HEADER, secret: 'signing' }, handler: async () => ({ ok: true }) }
    ]
  }
})

/** What the untrusted module's routes passed to the sandbox, for the check that only a session route names its caller. */
export const passed: SandboxRouteRequest[] = []
/** An untrusted module (decision 0011) whose sandbox answers every route, recording what it was given. */
export const sandboxProbe = untrustedModuleOf({
  name: 'sandbox-probe',
  version: '1.0.0',
  createdAt: new Date(),
  manifest: {
    format: 1,
    formatVersion: 2,
    name: 'sandbox-probe',
    version: '1.0.0',
    description: 'Test only',
    capabilities: { http: {} },
    routes: [
      { method: 'GET', path: '/open', auth: 'public', rateLimit: { limit: 1000, windowMs: 60_000 } },
      { method: 'POST', path: '/editors', auth: 'session' }
    ],
    dashPages: [],
    code: 'export default {}'
  } as never
}, {
  route: async (_plugin, request) => {
    passed.push(request)
    return Response.json({ ok: true })
  },
  event: async () => {},
  health: async () => ({ ok: true }),
  schedule: async () => {}
})

/** What each path parameter is called with. */
export const PARAMS: Record<string, string> = {
  id: ID,
  // Not the instance's webhook token (decision 0013 point 22): every actor gets 404.
  token: 'not-the-webhook-token',
  versionId: ID,
  // The backup: there is no bucket in the sweep, so an admin's confirmation and copy answer 404.
  kind: 'backup',
  itemId: ID,
  submission: ID,
  delivery: ID,
  membership: ID,
  invite: ID,
  plugin: 'no-such-plugin',
  provider: 'no-such-provider',
  account: 'default',
  capability: 'kv',
  process: 'no-such-process',
  name: 'no-such-plugin',
  version: '1.0.0',
  // Not the custom role the `custom` actor has, which a DELETE would remove.
  key: 'no-such-role',
  slug: POSTS,
  idOrSlug: 'no-such-entry',
  collection: 'lucide.json',
  language: 'en',
  list: 'no-such-list'
}

/** One transparent pixel, for the routes that take an uploaded file. */
export const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')
export const WRONG_PASSWORD = 'not-the-password'

/**
 * What a route is called with when an empty body or no query would be refused before its permission check (the
 * controllers parse their input first, as routes stay thin): input that passes the route's schema, so the service's
 * own check answers. It stays harmless where an actor is allowed: wrong passwords, made-up ids, nobody's address.
 */
export const INPUT: Record<string, { body?: unknown | ((actor: Actor) => unknown), query?: Record<string, string>, file?: true }> = {
  'PUT /api/me/profile': { body: { name: 'Swept' } },
  'POST /api/me/email': { body: { email: 'changed@example.test', currentPassword: WRONG_PASSWORD } },
  'POST /api/me/password': { body: { currentPassword: WRONG_PASSWORD, newPassword: 'another-long-password' } },
  'POST /api/me/two-factor/confirm': { body: { code: '000000' } },
  'POST /api/me/two-factor/disable': { body: { password: WRONG_PASSWORD } },
  'POST /api/me/passkeys/allow': { body: { password: WRONG_PASSWORD } },
  'POST /api/me/two-factor/start': { body: { password: WRONG_PASSWORD } },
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
  // Patch (RS5b) takes the same input as the full replace: the sweep's body must pass the schema, so the answer is
  // the actor's (401, 404, ...), not a 422 before anyone is asked.
  'PATCH /api/collections/:slug/:id': { body: { data: {}, baseVersionId: null } },
  'POST /api/collections/:slug/:id/versions/:versionId/restore': { body: { baseVersionId: null } },
  'POST /api/email/test': { body: { to: 'nobody@example.test' } },
  'POST /api/email/suppressions': { body: { address: 'sweep-blocked@example.test' } },
  'POST /api/v1/account/email/events/:token': { body: { event: 'hard_bounce', email: 'nobody@example.test' } },
  'POST /api/email/templates/:id/test': { body: { language: 'en', subject: 'Sweep', body: 'Sweep' } },
  'PUT /api/email/templates/:id/:language': { body: { subject: 'Sweep', body: 'Sweep' } },
  'PUT /api/email/settings': { body: { driver: 'smtp', fromName: 'Sweep', fromAddress: 'sweep@example.test', smtp: { host: '', port: 587, secure: false, username: '' } } },
  'POST /api/errors/module-parts': { body: { plugin: 'slot-probe', part: 'widget', id: 'sweep', message: 'Swept', path: '/' } },
  'PUT /api/errors/:id/resolved': { body: { resolved: true } },
  'PATCH /api/errors/alert-rules': { body: { rules: {} } },
  'POST /api/frontends': { body: { name: 'Sweep', address: 'https://sweep.example.test' } },
  // Not the POST's frontend: the parts run in any order, so the answer must not depend on whether it exists yet.
  'PUT /api/frontends/:id': { body: { name: 'Sweep edited', address: 'https://sweep-edited.example.test' } },
  'POST /api/frontends/:id/builds/report': { body: { ok: true } },
  // A purge webhook: adding one calls nothing.
  'POST /api/purge-targets': { body: { name: 'Sweep cache', fronts: 'api', driver: 'webhook', url: 'https://purge.example.test/purge' } },
  'GET /api/search/entries': { query: { q: 'swept' } },
  'GET /api/tax/oss': { query: { quarter: '2026-Q4' } },
  'PUT /api/tax/rates': { body: { country: 'DE', kind: 'standard', rate: null } },
  'PUT /api/tax/vies': { body: { vies: false } },
  'POST /api/locations': { body: { name: 'Voorbeeld', address: { line1: 'Kade 1', postalCode: '1011 AA', city: 'Amsterdam', country: 'NL' } } },
  'PUT /api/locations/:id': { body: { name: 'Voorbeeld', address: { line1: 'Kade 1', postalCode: '1011 AA', city: 'Amsterdam', country: 'NL' } } },
  'POST /api/media': { file: true },
  'POST /api/media/:id/crop': { body: { x: 0, y: 0, width: 1, height: 1 } },
  'POST /api/media/:id/replace': { file: true },
  'POST /api/packages/approvals': { body: { file: 'not a package' } },
  'POST /api/packages/approvals/:name/approve': { body: { hash: 'a'.repeat(64), ticket: 'not a ticket', confirm: 'another-name', acknowledged: [] } },
  'POST /api/packages/approvals/reauthenticate': { body: { name: 'no-such-plugin', hash: 'a'.repeat(64), password: 'not the password', code: '123456' } },
  'PUT /api/packages/capabilities/:name/:capability': { body: { on: true } },
  'PUT /api/packages/catalog/:name/enabled': { body: { enabled: true } },
  'PUT /api/settings/modules/:name': { body: { enabled: true } },
  // Off, as it is: the sweep must not close the instance it calls.
  'PUT /api/maintenance': { body: { on: false } },
  'PUT /api/packages/catalog/:name/settings': { body: { values: {} } },
  'PUT /api/packages/outbound': { body: { plugin: 'no-such-plugin', callsPerMinute: 5 } },
  'POST /api/packages/catalog/:name/uninstall': { body: { confirm: 'no-such-plugin' } },
  // An unknown preset: the service refuses it (VALIDATION) before any fetch.
  'POST /api/packages/presets/install': { body: { preset: 'no-such-preset' } },
  // An unknown preset: the service refuses it (VALIDATION) before any fetch.
  'POST /api/packages/presets/sample': { body: { preset: 'no-such-preset' } },
  'POST /api/packages/server': { body: { file: 'not a package', acceptTrusted: true } },
  'POST /api/packages/server/check': { body: { file: 'not a package' } },
  'POST /api/packages/server/batch': { body: { acceptTrusted: true, packages: [{ file: 'not a package' }] } },
  'POST /api/packages/server/batch/check': { body: { files: [{ file: 'not a package' }] } },
  'POST /api/packages/server/:name/kept': { body: {} },
  'POST /api/packages/untrusted': { body: { file: 'not a module', confirm: 'no-such-plugin' } },
  'POST /api/packages/untrusted/check': { body: { file: 'not a module' } },
  'POST /api/packages/untrusted/:name/remove': { body: { confirm: 'no-such-plugin' } },
  'PUT /api/packages/untrusted/:name/pages/:slug': { body: { values: {} } },
  'PUT /api/packages/untrusted/settings': { body: { allowUntrusted: false } },
  'POST /api/privacy/erase': { body: { email: 'nobody@example.test' } },
  'POST /api/consent/receipts/erase': { body: { receiptId: '00000000-0000-4000-8000-000000000001' } },
  'POST /api/consent/receipts/find': { body: { receiptId: '00000000-0000-4000-8000-000000000001' } },
  'POST /api/privacy/find': { body: { email: 'nobody@example.test' } },
  'PUT /api/dashboard/layout': { body: { cards: [], scope: 'own' } },
  'DELETE /api/dashboard/layout': { query: { scope: 'own' } },
  'PATCH /api/retention': { body: { days: {} } },
  'PATCH /api/backups': { body: { cron: '0 3 * * *', keep: { daily: 7, weekly: 4, monthly: 6 } } },
  'POST /api/backups/run': { body: {} },
  'POST /api/instance/data/:kind/confirm': { body: { password: 'wrong', code: '123456', options: { id: 'backup-x' } } },
  'POST /api/instance/data/:kind': { body: { ticket: 'none' } },
  'POST /api/instance/data/:kind/result': { body: { ticket: 'none' } },
  'POST /api/outside-services/retry': { body: { key: 'email:smtp.example.org:587' } },
  'POST /api/roles': { body: { key: 'swept-role', name: 'Swept', grants: [] } },
  'PUT /api/roles/:key': { body: { name: 'Swept', grants: [] } },
  'POST /api/team/groups': { body: { name: 'Swept' } },
  'PATCH /api/team/groups/:id': { body: { name: 'Swept' } },
  'PUT /api/collections/:slug/:id/groups': { body: { groups: [] } },
  'POST /api/programs': { body: { declaration: 'not a declaration' } },
  'POST /api/programs/:name/approve': { body: { confirm: 'another-name', password: WRONG_PASSWORD, code: '123456' } },
  'POST /api/tokens': { body: { name: 'Swept', kind: 'read' } },
  'POST /api/upgrades/preview': { body: { text: '{}' } },
  'POST /api/team': { body: { email: 'new@example.test', name: 'New', role: 'editor', password: PASSWORD } },
  'POST /api/accounts/:id/roles': { body: { role: 'no-such.role' } },
  'POST /api/organisations': { body: { name: 'Swept', owner: 'nobody@example.test' } },
  'PATCH /api/organisations/:id': { body: { name: 'Swept' } },
  'POST /api/organisations/:id/invites': { body: { email: 'nobody@example.test' } },
  'PATCH /api/organisations/:id/members/:account': { body: { rank: 'member' } },
  'POST /api/v1/account/organisations': { body: { name: 'Swept' } },
  'PATCH /api/v1/account/organisations/:id': { body: { name: 'Swept' } },
  'POST /api/v1/account/organisations/:id/invites': { body: { email: 'nobody@example.test' } },
  'PATCH /api/v1/account/organisations/:id/members/:account': { body: { rank: 'member' } },
  'POST /api/v1/account/organisations/:id/roles': { body: { account: ID, role: 'nobody:role' } },
  // A kind of message, or an event, no module sends: refused after the permission check.
  'POST /api/channels': { body: { transport: 'slack', name: 'Sweep', url: 'https://hooks.example.test/in', kinds: ['nobody.sends'] } },
  'PUT /api/channels/:id': { body: { transport: 'slack', name: 'Sweep', kinds: ['nobody.sends'] } },
  'POST /api/webhooks': { body: { url: 'https://hooks.example.test/in', events: ['nobody.sends.this'] } },
  'PUT /api/webhooks/:id': { body: { url: 'https://hooks.example.test/in', events: ['nobody.sends.this'] } },
  // Account accounts stay on: the account actor needs them.
  'PUT /api/accounts/settings': { body: { enabled: true } },
  'PUT /api/me/locale': { body: { locale: 'en' } },
  'PUT /api/me/appearance': { body: { theme: null } },
  'PUT /api/me/pinned-pages': { body: { paths: [] } },
  'PUT /api/settings/appearance': { body: { theme: null } },
  'GET /api/v1/content/media': { query: { ids: ID } },
  'GET /api/v1/content/preview': { query: { token: 'swept' } },
  'GET /api/v1/content/search': { query: { q: 'swept' } },
  'POST /api/v1/data/collections/:slug': { body: { data: {} } },
  'PUT /api/v1/data/collections/:slug/:id': { body: { data: {}, baseVersionId: null } },
  'PATCH /api/v1/data/collections/:slug/:id': { body: { data: {}, baseVersionId: null } },
  'POST /api/v1/account/access-probe/hook': { body: { event: 'swept' } },
  'POST /api/v1/account/content-probe/posts': { body: { title: 'From the sweep' } },
  'POST /api/v1/account/errors': { body: { message: 'Swept', path: '/' } },
  'POST /api/v1/account/links/peek': { body: { owner: 'nobody', purpose: 'nothing', token: 'not-a-token' } },
  'POST /api/v1/account/links/redeem': { body: { owner: 'nobody', purpose: 'nothing', token: 'not-a-token' } },
  'POST /api/v1/account/consent-receipt': { body: { receiptId: '00000000-0000-4000-8000-000000000001', configuration: '00000000-0000-4000-8000-000000000002', choices: [{ key: 'nobody.thing', version: '0123456789abcdef', granted: true }] } },
  // Users signing in (decision 0010): nobody's address, a wrong password, a made-up token. Signing up with a fresh
  // address makes an account no test signs in with; an address per actor keeps the per-account budgets out of the way.
  'POST /api/v1/account/sign-in': { body: { email: 'nobody@example.test', password: WRONG_PASSWORD } },
  'POST /api/v1/account/sign-up': { body: (actor: string) => ({ name: 'Swept', email: `swept-${actor}@example.test`, password: 'another-long-password' }) },
  'POST /api/v1/account/password-reset': { body: (actor: string) => ({ email: `nobody-${actor}@example.test` }) },
  'POST /api/v1/account/password-reset/confirm': { body: { token: 'x'.repeat(32), password: 'another-long-password' } },
  'POST /api/v1/account/delete': { body: { password: WRONG_PASSWORD } },
  'POST /api/v1/account/account-probe/notes': { body: { text: 'From the sweep' } }
}

/**
 * The routes registered for every method that are middleware (`app.use`), not handlers: the sweep skips them. A
 * handler registered with `.all()` is not among them: it is listed as `ALL /path` and fails the sweep as a route with no
 * line, until it is registered for the methods it serves (each then swept), or shown to be middleware and added here.
 */
export const MIDDLEWARE = new Set(['/*', '/api/v1/account/*'])

/** The routes that read a collection from their path (`:slug`) or their input: called again on the pages. */
export const onCollection = (route: string) =>
  /^[A-Z]+ (\/api\/collections|\/api\/v1\/data\/collections|\/api\/v1\/content\/collections)\/:slug(\/|$)/.test(route) || JSON.stringify(INPUT[route] ?? {}).includes(POSTS)

/** A way of calling a route again: its own line `METHOD /path#label`. */
export interface Variant {
  params?: Record<string, string>
  headers?: Record<string, string>
  body?: unknown
  /** INPUT with the posts replaced by the pages. */
  onPages?: true
}

/** The concrete path a route pattern is called at. */
export function concrete(pattern: string, params: Record<string, string> = {}): string {
  return pattern
    .replace(/:([A-Za-z]+)/g, (_, name: string) => {
      const value = params[name] ?? PARAMS[name]
      if (!value) throw new Error(`No value for :${name} in ${pattern}`)
      return value
    })
    .replace(/\/\*$/, '/sweep')
}

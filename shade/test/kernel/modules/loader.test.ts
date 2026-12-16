import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { pgTable, serial, text } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isMcpForbidden, MCP_TOOLS } from '../../../modules/ai/ai/server/mcp/tools.ts'
import { createTestDatabase } from '../../../kernel/db/testing.ts'
import { can, decide, listActions, listCoreActions, mayHold, ownerOf, moduleGrantsOf, resetPermissions, setModuleGrants } from '../../../kernel/permissions.ts'
import { registerCollectionActions } from '../../../modules/content/entries/shared/permissions.ts'
import { privateAction, privateCollection } from '../../testing/fixtures/private-collection.ts'
import { moduleActor } from '../../../kernel/actor.ts'
import type { ModuleRoute, ShadeModule } from '../../../kernel/modules/define.ts'
// Through the entry that loads every feature's manifest part first, as the API does.
import { activeMcpTools, loadModules, matchModuleRoute, moduleContentSources, setUntrustedModules, validateModule } from '../../../exports/installed-all.ts'
import { isInstalledModuleOn, setInstalledModuleSwitch } from '../../../kernel/modules/switch.ts'
import { modulesRequiring, requiresModule, sharedUseProblems, withRequirementsMet } from '../../../kernel/modules/requires.ts'
import { capabilityWords, derivedLinesOf, resolveCapabilities } from '../../../kernel/modules/capabilities/index.ts'
import { withProcessDefaults } from '../../../kernel/processes/supervisor.ts'
import { registerRetention, retentionTargets, unregisterRetention } from '../../../features/retention/server/retention.ts'
import { clearCollections, getCollection } from '../../../modules/content/entries/shared/index.ts'
import { activeConsentCategories, publicConsentCategories } from '../../../features/consent/server/consent.ts'
import { setModuleMessages } from '../../../kernel/messages.ts'
import { contactReference, accountReference } from '../../../module-sdk/server.ts'

const modulesDir = fileURLToPath(new URL('../../testing/fixtures/modules', import.meta.url))
const unusedDb = {} as never

/** A small valid module; tests break one rule at a time. Names are unique per test (registries are global). */
function testModule(name: string, extra: Partial<ShadeModule> = {}): ShadeModule {
  return {
    name,
    version: '1.0.0',
    description: 'Test plugin',
    permissions: {
      actions: { [`${name}.items.read`]: [], [`${name}.items.manage`]: [] } as never,
      grants: { editor: [`${name}.items.read`] as never[], ai: [`${name}.items.read`] as never[] }
    },
    server: {
      routes: [
        { method: 'GET', path: '/items', handler: async () => [] },
        { method: 'GET', path: '/items/:id', handler: async () => null },
        { method: 'POST', path: '/items', auth: 'public', rateLimit: { limit: 10, windowMs: 60_000, key: 'ip' }, handler: async () => null }
      ]
    },
    ...extra
  }
}

const tool = (name: string, action: string, readOnly = true) => ({
  spec: { name, description: 'test', action: action as never, readOnly, input: z.object({}), handler: async () => null },
  exposure: 'safe-for-ai' as const
})

/** A retention kind, as modules declare it. */
const retentionKind = { key: 'items', label: 'x', defaultDays: 30, minDays: 7, purge: async () => 0 }

afterEach(() => resetPermissions())

describe('validateModule', () => {
  it('rejects a name that is not kebab-case or collides with a core namespace (media, collections, …)', () => {
    expect(() => validateModule(testModule('Bad_Name'))).toThrow(/kebab-case/)
    expect(() => validateModule(testModule('media'))).toThrow(/reserved/)
    expect(() => validateModule(testModule('collections'))).toThrow(/reserved/)
    // Core's parts and built-in collections too (architecture review, bug 4); the website's parts are its module's.
    for (const name of ['accounts', 'consent', 'privacy', 'retention', 'data', 'ai', 'queue', 'webhook']) {
      expect(() => validateModule(testModule(name)), name).toThrow(/reserved/)
    }
    // The forms module may take its own name: core keeps no form builder.
    expect(() => validateModule(testModule('forms'))).not.toThrow()
    // The areas for managing modules under /api/packages, next to the modules' own routes (cleanup step 7b).
    for (const name of ['catalog', 'packages', 'server', 'untrusted']) expect(() => validateModule(testModule(name)), name).toThrow(/reserved/)
    // The account API's prefix, and the visitor API's before it.
    for (const name of ['account', 'visitor']) expect(() => validateModule(testModule(name)), name).toThrow(/reserved/)
  })

  it('rejects tables not prefixed with <snake_name>_', () => {
    const table = pgTable('items', { id: serial('id').primaryKey() })
    expect(() => validateModule(testModule('my-shop', { db: { tables: { table }, migrationsFolder: 'migrations' } })))
      .toThrow(/table "items" must start with "my_shop_"/)
  })

  it('rejects admin pages outside /modules/<name>/', () => {
    expect(() => validateModule(testModule('my-shop', { admin: { pages: [{ path: '/orders', file: 'src/admin/Orders.vue' }] } })))
      .toThrow(/admin page "\/orders"/)
  })

  it('rejects actions outside the plugin namespace and grants of foreign actions', () => {
    expect(() => validateModule(testModule('my-shop', { permissions: { actions: { 'pages.publish': [] } as never } }))).toThrow(/must start with "my-shop."/)
    expect(() => validateModule(testModule('my-shop', {
      permissions: { actions: { 'my-shop.items.read': [] } as never, grants: { editor: ['pages.publish'] as never[] } }
    }))).toThrow(/not one of the plugin's own actions/)
  })

  it('rejects a team role naming a core action, another plugin\'s action or another plugin\'s role (plugin roles)', () => {
    const withRoles = (roles: unknown) => testModule('my-shop', { permissions: { actions: { 'my-shop.items.read': [], 'my-shop.items.manage': [] } as never, roles: roles as never } })
    expect(() => validateModule(withRoles({
      manager: { label: 'Manager', required: ['my-shop.items.read', { action: 'team.roles.give', roles: ['manager', 'clerk'] }], actions: ['my-shop.items.manage'] },
      clerk: { label: 'Clerk', required: ['my-shop.items.read'] }
    }))).not.toThrow()
    // Core's actions, the team's above all, never reach a module's role.
    for (const action of ['media.delete', 'team.manage', 'settings.update']) {
      expect(() => validateModule(withRoles({ clerk: { label: 'Clerk', required: [action] } })), action).toThrow(`"${action}" in required is not one of the plugin's own actions`)
      expect(() => validateModule(withRoles({ clerk: { label: 'Clerk', actions: [action] } })), action).toThrow(`"${action}" in actions is not one of the plugin's own actions`)
    }
    expect(() => validateModule(withRoles({ clerk: { label: 'Clerk', actions: ['other-shop.items.read'] } }))).toThrow('"other-shop.items.read" in actions is not one of the plugin\'s own actions')
    // The roles a role gives (`team.roles.give` in `required`, decision 0010 point 3) are the module's own only, never
    // a core role, a custom role or another module's.
    for (const other of ['admin', 'editor', 'blog-editor', 'other-shop.manager', 'other-shop.clerk', 'other-shop:clerk']) {
      expect(() => validateModule(withRoles({ boss: { label: 'Boss', required: [{ action: 'team.roles.give', roles: [other] }] } })), other).toThrow(`"${other}" in team.roles.give is not one of the plugin's own roles`)
    }
    expect(() => validateModule(withRoles({ boss: { label: 'Boss', required: [{ action: 'team.roles.give', roles: ['boss'] }] } }))).not.toThrow()
    // Only in `required`, only that grant, and naming roles; `manages` was its name until batch K2, and is refused.
    expect(() => validateModule(withRoles({ boss: { label: 'Boss', manages: ['boss'] } }))).toThrow('"manages" is not a part of a role')
    for (const required of [[{ action: 'team.manage' }], [{ action: 'team.roles.give' }], [{ action: 'team.roles.give', roles: ['boss'], fields: {} }], [{ action: 'team.roles.give', roles: ['boss'] }, { action: 'team.roles.give', roles: ['boss'] }]]) {
      expect(() => validateModule(withRoles({ boss: { label: 'Boss', required } })), JSON.stringify(required)).toThrow('required must be a list of the plugin\'s actions')
    }
    expect(() => validateModule(withRoles({ boss: { label: 'Boss', actions: [{ action: 'team.roles.give', roles: ['boss'] }] } }))).toThrow('actions must be a list of the plugin\'s actions')
    expect(() => validateModule(withRoles({ Boss: { label: 'Boss' } }))).toThrow('must be a short key')
    expect(() => validateModule(withRoles({ boss: { required: [] } }))).toThrow('needs a label')
    expect(() => validateModule(withRoles({ boss: { label: 'Boss', grants: ['team.manage'] } }))).toThrow('"grants" is not a part of a role')
    expect(() => validateModule(withRoles(['boss']))).toThrow('permissions.roles must be an object')
  })

  it('rejects safe-for-ai MCP tools whose action is not granted to ai or is forbidden', () => {
    expect(() => validateModule(testModule('my-shop', { mcp: { tools: [tool('my_shop_manage', 'my-shop.items.manage', false)] } })))
      .toThrow(/not granted to ai/)
    expect(() => validateModule(testModule('my-shop', { mcp: { tools: [tool('my_shop_publish', 'collections.pages.publish', false)] } })))
      .toThrow(/never allowed over MCP/)
    expect(() => validateModule(testModule('my-shop', { mcp: { tools: [tool('list_pages', 'my-shop.items.read')] } })))
      .toThrow(/must start with "my_shop_"/)
    expect(() => validateModule(testModule('my-shop', { mcp: { tools: [tool('my_shop_list', 'my-shop.items.read')] } }))).not.toThrow()
  })

  it('lets a safe-for-ai MCP tool delete from the plugin\'s own collection that says aiDeletes, and never publish', () => {
    const collection = (aiDeletes: boolean) => ({ slug: 'my-shop-parts', labels: { singular: 'Part', plural: 'Parts' }, fields: [{ kind: 'text', name: 'title', label: 'Title' }], ...(aiDeletes ? { aiDeletes: true } : {}), access: { editor: ['read', 'create', 'update', 'publish', 'delete'], ai: ['read', 'delete'] } })
    const withTool = (aiDeletes: boolean, action: string) => testModule('my-shop', { collections: [collection(aiDeletes)] as never, mcp: { tools: [tool('my_shop_remove', action, false)] } })
    // What validating says of the tool (the fixture's collection has no tables, which is refused on its own).
    const said = (plugin: ReturnType<typeof withTool>) => {
      try {
        validateModule(plugin)
        return ''
      } catch (error) {
        return String(error)
      }
    }
    expect(said(withTool(true, 'collections.my-shop-parts.delete'))).not.toMatch(/my_shop_remove/)
    expect(said(withTool(false, 'collections.my-shop-parts.delete'))).toMatch(/my_shop_remove.*never allowed over MCP/)
    expect(said(withTool(true, 'collections.my-shop-parts.publish'))).toMatch(/my_shop_remove.*never allowed over MCP/)
  })

  it('rejects a safe-for-ai MCP tool that writes behind a read action', () => {
    expect(() => validateModule(testModule('my-shop', { mcp: { tools: [tool('my_shop_rename', 'my-shop.items.read', false)] } })))
      .toThrow(/writes but its action "my-shop.items.read" is a read/)
  })

  it('rejects duplicate method + path routes', () => {
    const handler = async () => null
    expect(() => validateModule(testModule('my-shop', {
      server: { routes: [{ method: 'GET', path: '/a', handler }, { method: 'GET', path: '/a', handler }] }
    }))).toThrow(/declared twice/)
  })

  it('takes a route as personal (a session only, never a token) on session routes only (D7)', () => {
    const handler = async () => null
    expect(() => validateModule(testModule('my-shop', { server: { routes: [{ method: 'GET', path: '/export.csv', personal: true, handler }] } }))).not.toThrow()
    expect(() => validateModule(testModule('my-shop', {
      server: { routes: [{ method: 'GET', path: '/export.csv', auth: 'token', personal: true, handler }] }
    }))).toThrow(/only a session route is personal/)
    expect(() => validateModule(testModule('my-shop', {
      server: { routes: [{ method: 'GET', path: '/export.csv', auth: 'public', personal: true, rateLimit: { limit: 10, windowMs: 60_000, key: 'ip' }, handler }] }
    }))).toThrow(/only a session route is personal/)
  })

  it('allows cross-origin answers on public routes only (decision 0013)', () => {
    const handler = async () => null
    expect(() => validateModule(testModule('my-shop', {
      server: { routes: [{ method: 'GET', path: '/script.js', auth: 'session', crossOrigin: true, handler }] }
    }))).toThrow(/only public routes may be cross-origin/)
    expect(() => validateModule(testModule('my-shop', {
      server: { routes: [{ method: 'GET', path: '/script.js', auth: 'public', crossOrigin: true, rateLimit: { limit: 600, windowMs: 60_000, key: 'ip' }, handler }] }
    }))).not.toThrow()
  })

  it('makes public and account GET routes that say what they answer live, never cached ones, and gives the plugin the realtime capability (decision 0014 point 11)', () => {
    const handler = async () => ({ status: 'paid' })
    const limit = { limit: 60, windowMs: 60_000, key: 'ip' } as const
    const answer = z.object({ status: z.string() })
    const topic = () => 'order:1'
    const plugin = (route: Partial<ModuleRoute>) => testModule('my-shop', { server: { routes: [{ method: 'GET', path: '/status', handler, ...route } as ModuleRoute] } })
    expect(() => validateModule(plugin({ auth: 'public', rateLimit: limit, answer, realtime: topic }))).not.toThrow()
    expect(() => validateModule(plugin({ auth: 'account', answer, realtime: topic }))).not.toThrow()
    for (const auth of ['session', 'token'] as const) {
      expect(() => validateModule(plugin({ auth, realtime: topic }))).toThrow(/route GET \/status: only public and account GET routes have realtime updates/)
    }
    expect(() => validateModule(plugin({ method: 'POST', auth: 'public', rateLimit: limit, answer, realtime: topic }))).toThrow(/only public and account GET routes have realtime updates/)
    expect(() => validateModule(plugin({ auth: 'public', rateLimit: limit, realtime: topic }))).toThrow(/a realtime route says what it answers/)
    expect(() => validateModule(plugin({ auth: 'public', rateLimit: limit, answer, realtime: topic, cache: { maxAgeSeconds: 60 } }))).toThrow(/a realtime route is never cached/)
    expect(() => validateModule(plugin({ auth: 'public', rateLimit: limit, answer, realtime: 'order' as never }))).toThrow(/realtime must be a function/)
    expect(derivedLinesOf(plugin({ auth: 'public', rateLimit: limit, answer, realtime: topic }), 'realtime')).toEqual(['GET /status'])
    expect(derivedLinesOf(plugin({ auth: 'public', rateLimit: limit, answer }), 'realtime')).toEqual([])
  })

  it('takes a cache on public GET routes only, never on account, session or token routes, and at most a day (decision 0013 point 18)', () => {
    const handler = async () => null
    const limit = { limit: 600, windowMs: 60_000, key: 'ip' } as const
    const plugin = (route: Partial<ModuleRoute>) => testModule('my-shop', { server: { routes: [{ method: 'GET', path: '/card.svg', handler, ...route } as ModuleRoute] } })
    expect(() => validateModule(plugin({ auth: 'public', rateLimit: limit, cache: { maxAgeSeconds: 300, staleWhileRevalidateSeconds: 86_400 } }))).not.toThrow()
    expect(() => validateModule(plugin({ auth: 'public', rateLimit: limit, cache: { maxAgeSeconds: 86_400 } }))).not.toThrow()
    // A route that knows who is calling is never public, whatever it declares.
    for (const auth of ['account', { account: 'cards.read' }, 'session', 'token'] as const) {
      expect(() => validateModule(plugin({ auth, cache: { maxAgeSeconds: 60 } })), JSON.stringify(auth)).toThrow(/route GET \/card\.svg: only public GET routes may be cached/)
    }
    expect(() => validateModule(plugin({ auth: 'public', rateLimit: limit, cache: { maxAgeSeconds: 60 } }))).not.toThrow()
    expect(() => validateModule(plugin({ method: 'POST', auth: 'public', rateLimit: limit, cache: { maxAgeSeconds: 60 } }))).toThrow(/only public GET routes may be cached/)
    // Whole seconds from 1 to a day, and nothing else in it.
    for (const cache of [{ maxAgeSeconds: 0 }, { maxAgeSeconds: 86_401 }, { maxAgeSeconds: 1.5 }, { maxAgeSeconds: '60' }, {}]) {
      expect(() => validateModule(plugin({ auth: 'public', rateLimit: limit, cache: cache as never })), JSON.stringify(cache)).toThrow(/cache\.maxAgeSeconds must be a whole number of seconds from 1 to 86400/)
    }
    expect(() => validateModule(plugin({ auth: 'public', rateLimit: limit, cache: { maxAgeSeconds: 60, staleWhileRevalidateSeconds: 86_401 } }))).toThrow(/cache\.staleWhileRevalidateSeconds/)
    expect(() => validateModule(plugin({ auth: 'public', rateLimit: limit, cache: { maxAgeSeconds: 60, private: true } as never }))).toThrow(/cache has keys SHADE does not know: private/)
    expect(() => validateModule(plugin({ auth: 'public', rateLimit: limit, cache: 60 as never }))).toThrow(/cache must be \{ maxAgeSeconds, staleWhileRevalidateSeconds\? \}/)
  })

  it('takes a body limit of its own on session routes only, a whole number up to 10 MB (batch E5)', () => {
    const handler = async () => null
    const routes = (...list: NonNullable<ShadeModule['server']>['routes']) => ({ server: { routes: list } })
    expect(() => validateModule(testModule('my-shop', routes({ method: 'POST', path: '/files', bodyLimit: 6 * 1024 * 1024, handler })))).not.toThrow()
    expect(() => validateModule(testModule('my-shop', routes({ method: 'POST', path: '/files', auth: 'token', bodyLimit: 1024, handler }))))
      .toThrow(/POST \/files: bodyLimit is for session routes only/)
    for (const bodyLimit of [0, 1.5, 10 * 1024 * 1024 + 1, '1024' as never]) {
      expect(() => validateModule(testModule('my-shop', routes({ method: 'POST', path: '/files', bodyLimit, handler }))), String(bodyLimit)).toThrow(/bodyLimit must be a whole number of bytes from 1 to/)
    }
  })

  it('requires a rate limit on public routes, counted by what callers cannot change, with a real limit and window (decision 0009)', () => {
    const handler = async () => null
    const routes = (...list: NonNullable<ShadeModule['server']>['routes']) => ({ server: { routes: list } })
    expect(() => validateModule(testModule('my-shop', routes({ method: 'GET', path: '/stock', auth: 'public', handler }))))
      .toThrow(/GET \/stock: a public route needs a rate limit/)
    expect(() => validateModule(testModule('my-shop', routes({ method: 'GET', path: '/stock', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'account' }, handler }))))
      .toThrow(/only account routes can be limited per account/)
    expect(() => validateModule(testModule('my-shop', routes({ method: 'GET', path: '/mine', auth: 'session', rateLimit: { limit: 60, windowMs: 60_000, key: 'account' }, handler }))))
      .toThrow(/only account routes can be limited per account/)
    // A public route counts per IP only: a caller sending a new token each time would otherwise have no limit.
    expect(() => validateModule(testModule('my-shop', routes({ method: 'GET', path: '/stock', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'token' }, handler }))))
      .toThrow(/GET \/stock: a public route's rate limit counts per ip, not "token"/)
    expect(() => validateModule(testModule('my-shop', routes({ method: 'GET', path: '/mine', auth: 'account', rateLimit: { limit: 60, windowMs: 60_000, key: 'token' }, handler }))))
      .toThrow(/GET \/mine: an account route's rate limit counts per ip or account, not "token"/)
    // A limit that limits nothing: zero, negative, fractional, endless, or a window under a second.
    for (const [limit, windowMs] of [[0, 60_000], [-1, 60_000], [1.5, 60_000], [Infinity, 60_000], [Number.NaN, 60_000]]) {
      expect(() => validateModule(testModule('my-shop', routes({ method: 'GET', path: '/stock', auth: 'public', rateLimit: { limit: limit!, windowMs: windowMs!, key: 'ip' }, handler }))), String(limit))
        .toThrow(/rateLimit\.limit must be a whole number of at least 1/)
    }
    for (const windowMs of [0, 999, -60_000, 1500.5, Infinity]) {
      expect(() => validateModule(testModule('my-shop', routes({ method: 'GET', path: '/stock', auth: 'account', rateLimit: { limit: 5, windowMs, key: 'account' }, handler }))), String(windowMs))
        .toThrow(/rateLimit\.windowMs must be a whole number of at least 1000/)
    }
    expect(() => validateModule(testModule('my-shop', routes(
      { method: 'GET', path: '/stock', auth: 'public', rateLimit: { limit: 1, windowMs: 1000, key: 'ip' }, handler },
      { method: 'GET', path: '/mine', auth: 'account', rateLimit: { limit: 30, windowMs: 60_000, key: 'ip' }, handler },
      { method: 'GET', path: '/admin', auth: 'token', rateLimit: { limit: 30, windowMs: 60_000, key: 'token' }, handler }
    )))).not.toThrow()
    // An account route gets the default limit when it declares none.
    expect(() => validateModule(testModule('my-shop', routes(
      { method: 'GET', path: '/mine', auth: 'account', handler },
      { method: 'POST', path: '/mine', auth: 'account', rateLimit: { limit: 5, windowMs: 60_000, key: 'account' }, handler }
    )))).not.toThrow()
  })

  it('rejects an auth mode it does not know, and an account route that is a webhook', () => {
    const handler = async () => null
    expect(() => validateModule(testModule('my-shop', { server: { routes: [{ method: 'GET', path: '/x', auth: 'visitors' as never, handler }] } })))
      .toThrow(/auth "visitors" is not one of session, token, public, account/)
    expect(() => validateModule(testModule('my-shop', { server: { routes: [{ method: 'POST', path: '/hook', auth: 'account', webhook: { scheme: 'hmac', header: 'x-signature', secret: 'secret' }, handler }] } })))
      .toThrow(/an account route cannot be a webhook/)
  })

  it('refuses a webhook route SHADE cannot check: an unknown scheme, hmac without its header, headers on a scheme that has its own, secrets not named, idempotent (decision 0002 point 9.9)', () => {
    const handler = async () => null
    const settings = { fields: [{ kind: 'text' as const, name: 'signing', label: 'Signing secret' }, { kind: 'text' as const, name: 'signingBefore', label: 'Previous signing secret' }], secrets: ['signing', 'signingBefore'] }
    const hook = (webhook: unknown, extra: Record<string, unknown> = {}) => testModule('my-shop', { settings, server: { routes: [{ method: 'POST', path: '/hook', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' }, webhook: webhook as never, handler, ...extra }] } })
    expect(() => validateModule(hook({ scheme: 'stripe', secret: 'signing', previousSecret: 'signingBefore' }))).not.toThrow()
    expect(() => validateModule(hook({ scheme: 'hmac', header: 'x-signature', deliveryIdHeader: 'x-delivery', secret: 'signing' }))).not.toThrow()
    expect(() => validateModule(hook({ scheme: 'paypal', secret: 'signing' }))).toThrow(/webhook.scheme must be one of hmac, stripe, standard/)
    expect(() => validateModule(hook({ header: 'x-signature', secret: 'signing' }))).toThrow(/webhook.scheme must be one of/)
    expect(() => validateModule(hook({ scheme: 'hmac', secret: 'signing' }))).toThrow(/an hmac webhook names the header of its signature/)
    expect(() => validateModule(hook({ scheme: 'standard', header: 'x-signature', secret: 'signing' }))).toThrow(/only an hmac webhook names its headers/)
    expect(() => validateModule(hook({ scheme: 'standard', secret: '' }))).toThrow(/webhook.secret must name a secret setting/)
    expect(() => validateModule(hook({ scheme: 'standard', secret: 'signing', previousSecret: 'signing' }))).toThrow(/webhook.previousSecret must name another secret setting/)
    expect(() => validateModule(hook({ scheme: 'standard', secret: 'signing' }, { idempotent: true }))).toThrow(/a webhook route is not idempotent by Idempotency-Key/)
    // Both secrets are sealed secret settings, never plain ones.
    expect(() => validateModule(hook({ scheme: 'standard', secret: 'signing', previousSecret: 'region' }))).toThrow(/webhook route \/hook: "region" is not a secret setting/)
  })

  it('takes what a visitor route says it answers only when a page can show it (decision 0015)', () => {
    const handler = async () => null
    const route = (answer: unknown, auth: 'account' | 'session' = 'account') => testModule('my-shop', { server: { routes: [{ method: 'GET', path: '/x', auth, answer: answer as z.ZodType, handler }] } })
    expect(() => validateModule(route(z.object({ days: z.array(z.object({ label: z.string(), free: z.number().int(), more: z.url().optional() })), note: z.string().nullable() })))).not.toThrow()
    expect(() => validateModule(route(z.object({ x: z.string() }), 'session'))).toThrow(/only public and account routes say what they answer/)
    expect(() => validateModule(route({ type: 'object' }))).toThrow(/answer must be a zod schema/)
    expect(() => validateModule(route(z.union([z.string(), z.number()])))).toThrow(/one of several types/)
    expect(() => validateModule(route(z.object({ when: z.date() })))).toThrow(/can't be described/)
    expect(() => validateModule(route(z.object({ constructor: z.string() })))).toThrow(/a field "constructor" bindings can't read/)
    expect(() => validateModule(route(z.record(z.string(), z.string())))).toThrow(/fields that aren't named/)
  })

  it('refuses a table referring to accounts unless a personal data source erases it (decision 0009)', () => {
    const notes = pgTable('my_shop_notes', { id: serial('id').primaryKey(), accountId: accountReference('account_id').notNull() })
    const db = { tables: { notes }, migrationsFolder: 'migrations' }
    const source = { key: 'notes', label: 'x', find: async () => [], erase: async () => 0 }
    expect(() => validateModule(testModule('my-shop', { db }))).toThrow(/table "my_shop_notes" refers to accounts/)
    // Listed nowhere, or only in a source that keeps its records, is not enough.
    expect(() => validateModule(testModule('my-shop', { db, personalData: [source] }))).toThrow(/refers to accounts/)
    expect(() => validateModule(testModule('my-shop', { db, personalData: [{ key: 'notes', label: 'x', find: async () => [], keepReason: 'x', tables: [notes] }] })))
      .toThrow(/refers to accounts/)
    expect(() => validateModule(testModule('my-shop', { db, personalData: [{ ...source, tables: [notes] }] }))).not.toThrow()
    // A table without an account column needs nothing.
    const items = pgTable('my_shop_items', { id: serial('id').primaryKey() })
    expect(() => validateModule(testModule('my-shop', { db: { tables: { items }, migrationsFolder: 'migrations' } }))).not.toThrow()
  })

  it('refuses a table referring to contacts unless a personal data source erases it (decision 0002 point 24)', () => {
    const orders = pgTable('my_shop_orders', { id: serial('id').primaryKey(), contactId: contactReference('contact_id').notNull() })
    const db = { tables: { orders }, migrationsFolder: 'migrations' }
    expect(() => validateModule(testModule('my-shop', { db }))).toThrow(/table "my_shop_orders" refers to contacts/)
    // A source that keeps everything is not enough; one that erases (and keeps the rest) is.
    expect(() => validateModule(testModule('my-shop', { db, personalData: [{ key: 'orders', label: 'x', find: async () => [], keepReason: 'x', tables: [orders] }] })))
      .toThrow(/refers to contacts/)
    expect(() => validateModule(testModule('my-shop', { db, personalData: [{ key: 'orders', label: 'x', find: async () => [], erase: async () => 0, keepReason: 'x', tables: [orders] }] })))
      .not.toThrow()
  })

  it('rejects collection slugs without the plugin prefix and lists every problem at once', () => {
    const error = (() => {
      try {
        validateModule(testModule('my-shop', { collections: [{ slug: 'products' } as never], schedules: [{ name: 'Tidy Up', intervalMs: 1000, run: async () => {} }] }))
      } catch (thrown) {
        return (thrown as Error).message
      }
    })()
    expect(error).toMatch(/collection "products"/)
    expect(error).toMatch(/schedule "Tidy Up"/)
  })

  it('rejects collections without their generated tables (decision 0011)', () => {
    const collection = { slug: 'my-shop-items' } as never
    expect(() => validateModule(testModule('my-shop', { collections: [collection] }))).toThrow(/"my-shop-items" has no tables: run shade-module collections/)
    expect(() => validateModule(testModule('my-shop', {
      collections: [collection],
      db: { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'my-shop-items': { main: {} } } }
    }))).not.toThrow()
  })
})

describe('validateModule: one problem at a time', () => {
  /** The lines `validateModule` lists for a module, in order; empty when it is valid. */
  function problemsOf(plugin: ShadeModule, trust?: 'trusted' | 'untrusted'): string[] {
    try {
      validateModule(plugin, trust)
      return []
    } catch (error) {
      return (error as Error).message.split('\n- ').slice(1)
    }
  }

  const claim = (key: string) => `"${key}" is not allowed: SHADE decides whether a plugin is trusted, never the plugin`
  const actionsMessage = 'permissions.actions must name each action with its classes: { "<plugin>.<action>": [] }'

  const cases: ReadonlyArray<readonly [string, ShadeModule, string[]]> = [
    ['a name whose tables would start like a core table', testModule('error-log'), ['name "error-log" is reserved by core: its tables would start like core\'s error_log']],
    ['a manifest that claims trust: listed once, not also as an unknown part', testModule('claims-trust', { trust: 'trusted' } as never), [claim('trust')]],
    ['a manifest that claims approval', testModule('claims-approval', { approval: { id: 'a1' } } as never), [claim('approval')]],
    ['permissions.actions as a list', testModule('actions-list', { permissions: { actions: [] } as never }), [actionsMessage]],
    ['permissions.actions as null', testModule('actions-null', { permissions: { actions: null } as never }), [actionsMessage]],
    ['permissions.actions as text: once, not a problem per character', testModule('actions-text', { permissions: { actions: 'actions-text.read' } as never }), [actionsMessage]],
    ['a route path without a leading slash', testModule('route-slash', { server: { routes: [{ method: 'GET', path: 'items', handler: async () => [] }] } }), ['route "items" must start with /']],
    ['a grant that is not one of the plugin’s own actions', testModule('grant-other', { permissions: { actions: { 'grant-other.items.read': [] } as never, grants: { editor: ['media.read'] as never[] } } }), ['grant of "media.read" to editor is not one of the plugin\'s own actions']]
  ]

  it.each(cases)('lists %s', (_label, plugin, problems) => {
    expect(problemsOf(plugin)).toEqual(problems)
  })

  it('takes the plugin’s trust from the caller only, never from its own `sandbox`, which a trusted plugin may not set', () => {
    const processes = [{ name: 'tick', run: async () => {} }] as never
    const refusal = 'processes are for trusted plugins only: an untrusted plugin cannot keep work running'
    const sandboxClaim = '"sandbox" is not allowed: SHADE sets it for sandbox packages only, never the plugin'
    for (const trust of [undefined, 'trusted'] as const) {
      const problems = problemsOf(testModule(`boxed-${trust ?? 'default'}`, { sandbox: true, processes } as never), trust)
      expect(problems).toContain(sandboxClaim)
      expect(problems).not.toContain(refusal)
    }
    expect(problemsOf(testModule('plain-untrusted', { processes } as never), 'untrusted')).toContain(refusal)
    expect(problemsOf(testModule('boxed-untrusted', { sandbox: true, processes } as never), 'untrusted')).not.toContain(sandboxClaim)
  })

  it('skips a role granted nothing', () => {
    const grants = { editor: undefined, ai: [] } as never
    expect(problemsOf(testModule('grant-none', { permissions: { actions: { 'grant-none.items.read': [] } as never, grants } }))).toEqual([])
  })
})

describe('publish checks and uploaded plugins (architecture review, bug 3)', () => {
  const tables = { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'my-shop-items': { main: {} } } }
  const check = async () => []

  it('accepts publish checks only on the plugin’s own collections', () => {
    const collections = [{ slug: 'my-shop-items' } as never]
    expect(() => validateModule(testModule('my-shop', { collections, db: tables, publishChecks: { 'my-shop-items': check } }))).not.toThrow()
    expect(() => validateModule(testModule('my-shop', { collections, db: tables, publishChecks: { posts: check } })))
      .toThrow(/publish check on "posts" must be on one of the plugin's own collections/)
  })

  it('refuses every part an uploaded plugin may not have, not only the ones listed once', () => {
    const uploaded = (extra: Partial<ShadeModule>): ShadeModule => ({ name: 'uploaded-probe', version: '1.0.0', description: 'Test', ...extra })
    for (const extra of [
      { publishChecks: { posts: check } },
      { provides: {} },
      { retention: [] },
      { personalData: [] },
      { consent: { categories: [] } },
      { allowedSources: {} },
      { guards: async () => [] },
      { onEnable: async () => {} },
      { services: ['accounts' as const] }
    ] as Partial<ShadeModule>[]) {
      expect(() => setUntrustedModules([uploaded(extra)]), Object.keys(extra)[0]).toThrow(/may not have|needs the \w+ capability, which needs a trusted plugin/)
    }
    expect(() => setUntrustedModules([uploaded({ capabilities: { email: {}, subscribe: {} }, on: { 'entries.entry.published': async () => {} } })])).not.toThrow()
    // Its capabilities too (decision 0011): one only trusted modules may have is refused, whatever the sandbox package said.
    expect(() => setUntrustedModules([uploaded({ capabilities: { webhooks: {} } })])).toThrow(/requires the webhooks capability, which needs a trusted plugin/)
    // Schedules run in the sandbox (decision 0011 point 20), by interval or by cron, with the capability, at most 5.
    const nightly = (name: string) => ({ name, cron: '0 3 * * *', timeZone: 'Europe/Amsterdam', run: async () => {} })
    expect(() => setUntrustedModules([uploaded({ capabilities: { schedule: {} }, schedules: [nightly('nightly')] })])).not.toThrow()
    expect(() => setUntrustedModules([uploaded({ capabilities: { schedule: {} }, schedules: ['a', 'b', 'c', 'd', 'e', 'f'].map(nightly) })])).toThrow(/at most 5 schedules: it has 6/)
    setUntrustedModules([])
  })
})

describe('the SHADE versions a plugin works with (decision 0011)', () => {
  it('rejects a range it cannot read', () => {
    expect(() => validateModule(testModule('bad-range', { shade: 'latest' }))).toThrow(/shade "latest" must be a version range/)
  })

  it('refuses a plugin made for another version of SHADE, and loads one made for this one', async () => {
    await expect(loadModules([testModule('too-new', { shade: '^99.0.0' })], { db: unusedDb, migrate: false, modulesDir }))
      .rejects.toThrow(/"too-new" works with SHADE \^99\.0\.0, this is SHADE \d+\.\d+\.\d+/)
    await expect(loadModules([testModule('fits', { shade: '*' })], { db: unusedDb, migrate: false, modulesDir })).resolves.toBeDefined()
  })
})

describe('loadModules', () => {
  it('rejects duplicate plugin names', async () => {
    await expect(loadModules([testModule('twice'), testModule('twice')], { db: unusedDb, migrate: false, modulesDir }))
      .rejects.toThrow(/is given twice/)
  })

  it('refuses a server package whose manifest sets sandbox: it runs in the API\'s process, so it may not show as untrusted', async () => {
    // What a server package's module.mjs exports, as the start hands it over: `sandbox` is SHADE's to set, for sandbox
    // packages only. Judged by it, this one would pass as untrusted and show as one on the Modules screen.
    const sandbox = { author: null, capabilities: [], hosts: [], installedAt: '2026-11-26T10:00:00.000Z' }
    const claiming: ShadeModule = { name: 'claims-sandbox', version: '1.0.0', description: 'Test plugin', shade: '*', sandbox }
    await expect(loadModules([claiming], { db: unusedDb, migrate: false, modulesDir }))
      .rejects.toThrow('"sandbox" is not allowed: SHADE sets it for sandbox packages only, never the plugin')
    // Only the code that builds a sandbox package's module sets it, and says so: the module is then untrusted.
    expect(() => validateModule(claiming, 'untrusted')).not.toThrow()
  })

  it('registers actions and grants (can() sees them afterwards)', async () => {
    await loadModules([testModule('grants-test')], { db: unusedDb, migrate: false, modulesDir })
    expect(can({ role: 'editor' }, 'grants-test.items.read' as never)).toBe(true)
    expect(can({ role: 'editor' }, 'grants-test.items.manage' as never)).toBe(false)
    expect(can({ role: 'admin' }, 'grants-test.items.manage' as never)).toBe(true)
  })

  it('exposes only safe-for-ai plugin tools next to MCP_TOOLS', async () => {
    const loaded = await loadModules([testModule('tools-test', {
      mcp: { tools: [tool('tools_test_list', 'tools-test.items.read'), { ...tool('tools_test_all', 'tools-test.items.read'), exposure: 'admin-only' }] }
    })], { db: unusedDb, migrate: false, modulesDir })
    expect(loaded.routes).toBeDefined()
    expect(activeMcpTools().map(spec => spec.name)).toEqual([...MCP_TOOLS.map(spec => spec.name), 'tools_test_list'])
    // Switched off, its tools are gone; a new load starts the module tools afresh.
    setInstalledModuleSwitch(['tools-test'], [])
    expect(activeMcpTools()).toHaveLength(MCP_TOOLS.length)
    setInstalledModuleSwitch([], [])
    await loadModules([], { db: unusedDb, migrate: false, modulesDir })
    expect(activeMcpTools()).toHaveLength(MCP_TOOLS.length)
  })

  it('refuses a part no kernel code or feature slot owns, instead of ignoring it (decision 0003)', () => {
    expect(() => validateModule({ ...testModule('unknown-part'), widgets: [] } as never)).toThrow(/"widgets" is not a part SHADE knows/)
  })

  it('prefixes job names with the plugin name', async () => {
    const loaded = await loadModules([testModule('jobs-test', { schedules: [{ name: 'tidy', intervalMs: 1000, run: async () => {} }] })], { db: unusedDb, migrate: false, modulesDir })
    expect(loaded.schedules.map(schedule => schedule.name)).toEqual(['jobs-test.tidy'])
  })

  it('loads a cron schedule with its time zone, and refuses one it cannot read when the plugin loads (decision 0013 point 13)', async () => {
    const run = async () => {}
    const loaded = await loadModules([testModule('cron-test', { schedules: [
      { name: 'nightly', cron: '0 3 * * *', timeZone: 'Europe/Amsterdam', run },
      { name: 'weekdays', cron: '30 8 * * mon-fri', run }
    ] })], { db: unusedDb, migrate: false, modulesDir })
    expect(loaded.schedules).toMatchObject([
      { name: 'cron-test.nightly', plugin: 'cron-test', cron: '0 3 * * *', timeZone: 'Europe/Amsterdam' },
      { name: 'cron-test.weekdays', plugin: 'cron-test', cron: '30 8 * * mon-fri' }
    ])
    const refused = (schedule: Record<string, unknown>) => () => validateModule(testModule('cron-test', { schedules: [{ name: 'tidy', run, ...schedule } as never] }))
    expect(refused({ cron: '0 0 3 * * *' })).toThrow(/schedule "tidy": "0 0 3 \* \* \*" has 6 fields: SHADE's cron has no seconds/)
    expect(refused({ cron: '@daily' })).toThrow(/schedule "tidy": "@daily": aliases such as @daily are not supported/)
    expect(refused({ cron: '0 3 * * funday' })).toThrow(/unknown name "funday" in the day of week field/)
    expect(refused({ cron: '0 0 L * *' })).toThrow(/L, W, # and \? are not supported/)
    expect(refused({ cron: '0 3 * * *', timeZone: 'Mars/Olympus' })).toThrow(/schedule "tidy": "Mars\/Olympus" is not a time zone SHADE knows/)
    expect(refused({ cron: '0 3 * * *', intervalMs: 1000 })).toThrow(/schedule "tidy" gives both intervalMs and cron: give one/)
    expect(refused({})).toThrow(/schedule "tidy" needs intervalMs or cron/)
    expect(refused({ intervalMs: 1000, timeZone: 'UTC' })).toThrow(/a time zone goes with a cron expression, not an interval/)
    expect(refused({ intervalMs: 0.5 })).toThrow(/intervalMs must be a whole number of milliseconds, at least 1/)
    // A timer cannot wait longer than 2^31 - 1 ms (about 24.8 days): it would fire at once. A longer wait is a cron expression.
    expect(refused({ intervalMs: 2 ** 31 })).toThrow(/at most 2147483647/)
  })

  it('loads a trusted plugin\'s processes with their parameters, and refuses a process without them (decision 0013 point 12)', async () => {
    const run = async () => {}
    const processes = [{ name: 'presence', run }, { name: 'sync', run }]
    const capabilities = { process: { processes: { presence: { mode: 'singleton' as const }, sync: { mode: 'per-instance' as const, memoryMb: 128 } } } }
    const loaded = await loadModules([testModule('process-test', { processes, capabilities })], { db: unusedDb, migrate: false, modulesDir })
    expect(loaded.plugins[0]?.processes?.map(process => process.name)).toEqual(['presence', 'sync'])
    const refused = (extra: Partial<ShadeModule>) => () => validateModule(testModule('process-test', extra))
    // Each process needs its parameters, and the declaration names no process the manifest doesn't have.
    expect(refused({ processes })).toThrow(/processes need the process capability with each process's parameters/)
    expect(refused({ processes, capabilities: { process: { processes: { presence: { mode: 'singleton' } } } } })).toThrow(/process "sync" has no parameters in capabilities.process.processes/)
    expect(refused({ processes: [{ name: 'presence', run }], capabilities })).toThrow(/capabilities.process.processes names "sync", which is not one of the manifest's processes/)
    // A short name, once, with a run function and nothing else.
    expect(refused({ processes: [{ name: 'Presence', run }], capabilities: { process: { processes: { Presence: { mode: 'singleton' } } } } })).toThrow(/process "Presence" must be a short key/)
    expect(refused({ processes: [{ name: 'presence', run }, { name: 'presence', run }], capabilities: { process: { processes: { presence: { mode: 'singleton' } } } } })).toThrow(/process "presence" is declared twice/)
    expect(refused({ processes: [{ name: 'presence' }] as never, capabilities: { process: { processes: { presence: { mode: 'singleton' } } } } })).toThrow('each process must be { name, run(ctx, signal) }')
    expect(refused({ processes: [{ name: 'presence', run, mode: 'singleton' }] as never, capabilities: { process: { processes: { presence: { mode: 'singleton' } } } } })).toThrow(/process "presence" has keys SHADE does not know: mode/)
    // Its parameters within their limits (decision 0013 point 12).
    expect(refused({ processes: [{ name: 'presence', run }], capabilities: { process: { processes: { presence: { mode: 'singleton', memoryMb: 512 } } } } })).toThrow('capabilities.process.processes.presence.memoryMb: memoryMb must be at most 256 MB')
    await loadModules([], { db: unusedDb, migrate: false, modulesDir })
  })

  it('loads a plugin\'s own health check, trusted or untrusted, and refuses one that is not a function (decision 0013 point 19)', () => {
    const health = async () => ({ ok: true })
    expect(() => validateModule(testModule('health-test', { health }))).not.toThrow()
    expect(() => validateModule(testModule('health-test', { health, permissions: undefined }), 'untrusted')).not.toThrow()
    expect(() => validateModule(testModule('health-test', { health: { ok: true } as never }))).toThrow('health must be a function (ctx, signal) => Promise<{ ok, note? }>')
  })

  it('refuses a process with less than 64 MB, and gives one without memoryMb 64', () => {
    const run = async () => {}
    const plugin = (memoryMb?: number) => testModule('memory-test', {
      processes: [{ name: 'presence', run }],
      capabilities: { process: { processes: { presence: { mode: 'singleton', ...(memoryMb === undefined ? {} : { memoryMb }) } } } }
    })
    // 63 is refused, in one sentence naming the minimum and why; 64 is the least it takes.
    expect(() => validateModule(plugin(63))).toThrow('capabilities.process.processes.presence.memoryMb: memoryMb must be at least 64 MB: a process\'s thread needs about 30 MB for SHADE\'s own code before the plugin\'s')
    expect(() => validateModule(plugin(64))).not.toThrow()
    // Left out, it is 64: what the worker gives the thread, and what the consent shows.
    expect(() => validateModule(plugin())).not.toThrow()
    expect(withProcessDefaults({ mode: 'singleton' }).memoryMb).toBe(64)
    expect(capabilityWords('process', resolveCapabilities(plugin()).process!.params)).toEqual(['presence: singleton, 64 MB, at most 10 restarts'])
  })

  it('refuses processes in an untrusted plugin, as a part and as a capability (decision 0013 point 12)', () => {
    const run = async () => {}
    const uploaded = (extra: Partial<ShadeModule>): ShadeModule => ({ name: 'uploaded-probe', version: '1.0.0', description: 'Test', ...extra })
    const processes = [{ name: 'presence', run }]
    const process = { processes: { presence: { mode: 'singleton' as const } } }
    // Not a part an untrusted module may have, whatever it declares.
    expect(() => setUntrustedModules([uploaded({ processes })])).toThrow('processes needs the process capability, which needs a trusted plugin')
    expect(() => setUntrustedModules([uploaded({ processes, capabilities: { process } })])).toThrow('processes needs the process capability, which needs a trusted plugin')
    // The capability: refused when required, whatever the sandbox package said.
    expect(() => setUntrustedModules([uploaded({ capabilities: { process } })])).toThrow(/requires the process capability, which needs a trusted plugin/)
    // And the loader's own check, for a module it is told is untrusted.
    expect(() => validateModule(uploaded({ processes, capabilities: { process } }), 'untrusted')).toThrow(/processes are for trusted plugins only/)
    setUntrustedModules([])
  })

  it('is all-or-nothing: a failing plugin leaves nothing registered', async () => {
    const good = testModule('all-or-nothing', { retention: [{ ...retentionKind, key: 'items' }] })
    const bad = testModule('media')
    await expect(loadModules([good, bad], { db: unusedDb, migrate: false, modulesDir })).rejects.toThrow(/reserved/)
    expect(listActions()).not.toContain('all-or-nothing.items.read')
    expect(retentionTargets().map(target => target.key)).not.toContain('all-or-nothing.items')
  })

  it('refuses what a plugin declares twice, before anything registers (second architecture review)', () => {
    const twice = (extra: Partial<ShadeModule>) => () => validateModule(testModule('twice', extra))
    expect(twice({ retention: [retentionKind, retentionKind] })).toThrow(/retention kind "items" is declared twice/)
    expect(twice({ schedules: [{ name: 'tidy', intervalMs: 1000, run: async () => {} }, { name: 'tidy', intervalMs: 5000, run: async () => {} }] })).toThrow(/schedule "tidy" is declared twice/)
    expect(twice({ db: { tables: {}, collectionTables: { pages: {} } } as never })).toThrow(/collection table "pages" must start with "twice-"/)
  })

  it('keeps the plugins loaded before when registering fails halfway', async () => {
    const before = testModule('before')
    await loadModules([before], { db: unusedDb, migrate: false, modulesDir })
    // Taken outside any module, so validation cannot see it: the retention registry throws while registering.
    registerRetention({ ...retentionKind, key: 'broken.items' })
    try {
      const broken = testModule('broken', { retention: [retentionKind] })
      await expect(loadModules([before, broken], { db: unusedDb, migrate: false, modulesDir })).rejects.toThrow(/already registered/)
      expect(can({ role: 'editor' }, 'before.items.read' as never)).toBe(true)
      expect(listActions()).not.toContain('broken.items.read')
    } finally {
      unregisterRetention('broken.items')
    }
  })

  it('refuses account routes in an uploaded plugin: they keep public and session routes (decision 0009)', async () => {
    const loaded = await loadModules([], { db: unusedDb, migrate: false, modulesDir })
    const route = { method: 'GET' as const, path: '/mine', auth: 'account' as const, handler: async () => null }
    const upload = { name: 'upload-visitor', version: '1.0.0', description: 'x', sandbox: true, server: { routes: [route] } }
    expect(() => setUntrustedModules([upload as never])).toThrow('server: account and token routes need a trusted plugin: GET /mine (account)')
    expect(matchModuleRoute(loaded.routes, 'GET', 'upload-visitor', '/mine')).toBeNull()
  })

  it('refuses to migrate a plugin without generated migrations', async () => {
    const table = pgTable('no_migrations_items', { id: serial('id').primaryKey() })
    await expect(loadModules([testModule('no-migrations', { db: { tables: { table }, migrationsFolder: 'migrations' } })], { db: unusedDb, owner: unusedDb, migrate: true, modulesDir }))
      .rejects.toThrow(/no migrations/)
  })

  it('runs plugin migrations with a per-plugin migrations table only when migrate is true', async () => {
    const test = await createTestDatabase()
    try {
      const items = pgTable('loader_test_items', { id: serial('id').primaryKey(), name: text('name').notNull() })
      const exists = async () => (await test.owner.execute<{ found: string | null }>(sql`select to_regclass('loader_test_items') as found`))[0]?.found
      await loadModules([testModule('loader-test', { db: { tables: { items }, migrationsFolder: 'migrations' } })], { db: test.db, migrate: false, modulesDir })
      expect(await exists()).toBeNull()
      resetPermissions()
      await loadModules([testModule('loader-test', { db: { tables: { items }, migrationsFolder: 'migrations' } })], { db: test.db, owner: test.owner, migrate: true, modulesDir })
      expect(await exists()).toBe('loader_test_items')
      const history = await test.owner.execute<{ found: string | null }>(sql`select to_regclass('drizzle.__drizzle_migrations_loader_test') as found`)
      expect(history[0]?.found).toBe('drizzle.__drizzle_migrations_loader_test')
    } finally {
      await test.drop()
    }
  }, 30_000)

  it('asks the backup port before the pending migrations of a plugin, and migrates nothing when it fails (decision 0004 point 6)', async () => {
    const test = await createTestDatabase()
    try {
      resetPermissions()
      const items = pgTable('loader_test_items', { id: serial('id').primaryKey(), name: text('name').notNull() })
      const plugin = () => testModule('loader-test', { db: { tables: { items }, migrationsFolder: 'migrations' } })
      const exists = async () => (await test.owner.execute<{ found: string | null }>(sql`select to_regclass('loader_test_items') as found`))[0]?.found
      const failing = { before: vi.fn(async () => {
        throw new Error('the backup failed')
      }) }
      await expect(loadModules([plugin()], { db: test.db, owner: test.owner, migrate: true, modulesDir, backup: failing })).rejects.toThrow('the backup failed')
      expect(failing.before).toHaveBeenCalledWith({ core: [], modules: { 'loader-test': [expect.stringMatching(/^0000_/)] } })
      expect(await exists()).toBeNull()

      resetPermissions()
      const backup = { before: vi.fn(async () => {
        // Asked before anything runs.
        expect(await exists()).toBeNull()
      }) }
      const loaded = await loadModules([plugin()], { db: test.db, owner: test.owner, migrate: true, modulesDir, backup })
      expect(backup.before).toHaveBeenCalledOnce()
      expect(loaded.migrated).toEqual({ 'loader-test': [expect.stringMatching(/^0000_/)] })
      expect(await exists()).toBe('loader_test_items')

      // Nothing pending: no backup asked, nothing migrated.
      resetPermissions()
      const idle = { before: vi.fn(async () => {}) }
      expect((await loadModules([plugin()], { db: test.db, owner: test.owner, migrate: true, modulesDir, backup: idle })).migrated).toEqual({})
      expect(idle.before).not.toHaveBeenCalled()
    } finally {
      await test.drop()
    }
  }, 30_000)

  it('takes the migrations of a plugin from its own folder when it lives elsewhere (development mode)', async () => {
    const test = await createTestDatabase()
    try {
      resetPermissions()
      const items = pgTable('loader_test_items', { id: serial('id').primaryKey(), name: text('name').notNull() })
      await loadModules([testModule('loader-test', { db: { tables: { items }, migrationsFolder: 'migrations' } })], {
        db: test.db,
        owner: test.owner,
        migrate: true,
        modulesDir: fileURLToPath(new URL('../../../kernel/modules/nowhere', import.meta.url)),
        moduleDirs: { 'loader-test': `${modulesDir}/loader-test` }
      })
      expect((await test.owner.execute<{ found: string | null }>(sql`select to_regclass('loader_test_items') as found`))[0]?.found).toBe('loader_test_items')
    } finally {
      await test.drop()
    }
  }, 30_000)
})

describe('matchModuleRoute', () => {
  const routesOf = async (name: string) => (await loadModules([testModule(name)], { db: unusedDb, migrate: false, modulesDir })).routes

  it('matches method and exact path', async () => {
    const routes = await routesOf('match-a')
    expect(matchModuleRoute(routes, 'GET', 'match-a', '/items')?.route.path).toBe('/items')
    expect(matchModuleRoute(routes, 'post', 'match-a', '/items')?.route.auth).toBe('public')
  })

  it('captures :param segments', async () => {
    const routes = await routesOf('match-b')
    expect(matchModuleRoute(routes, 'GET', 'match-b', '/items/a%20b')?.params).toEqual({ id: 'a b' })
    expect(matchModuleRoute(routes, 'GET', 'match-b', '/items/v1.2')?.params).toEqual({ id: 'v1.2' })
  })

  it('refuses params that are folder steps or malformed: a worker would get another path', async () => {
    const routes = await routesOf('match-d')
    for (const id of ['..', '.', '%2E%2E', '%2e', '.%2E', '%']) expect(matchModuleRoute(routes, 'GET', 'match-d', `/items/${id}`), id).toBeNull()
  })

  it('returns null for unknown plugin, path or method', async () => {
    const routes = await routesOf('match-c')
    expect(matchModuleRoute(routes, 'GET', 'other', '/items')).toBeNull()
    expect(matchModuleRoute(routes, 'GET', 'match-c', '/nope')).toBeNull()
    expect(matchModuleRoute(routes, 'DELETE', 'match-c', '/items')).toBeNull()
    expect(matchModuleRoute(routes, 'GET', 'match-c', '/items/1/extra')).toBeNull()
  })
})

describe('consent categories', () => {
  const maps = { key: 'embed', label: 'consent.maps.label', description: 'consent.maps.description', purpose: 'consent.maps.purpose' }

  it('refuses categories whose texts are not keys, or with the same key twice', () => {
    expect(() => validateModule(testModule('consent-bad', { consent: { categories: [{ ...maps, label: { nl: 'Kaarten' } as never }] } }))).toThrow(/consent category "embed": label/)
    expect(() => validateModule(testModule('consent-twice', { consent: { categories: [maps, maps] } }))).toThrow(/declared twice/)
  })

  it('gives the site the categories of plugins that are on, in the page language', async () => {
    await loadModules([testModule('consent-maps', { consent: { categories: [maps] } })], { db: unusedDb, migrate: false, modulesDir })
    setModuleMessages('consent-maps', {
      en: { 'consent.maps.label': 'Maps', 'consent.maps.description': 'Load maps from Google.', 'consent.maps.purpose': 'Show the map on the page.' },
      nl: { 'consent.maps.label': 'Kaarten', 'consent.maps.description': 'Kaarten van Google laden.', 'consent.maps.purpose': 'De kaart op de pagina tonen.' }
    })
    expect(publicConsentCategories(await activeConsentCategories({} as never), 'nl', 'nl')).toEqual([{ key: 'consent-maps.embed', label: 'Kaarten', description: 'Kaarten van Google laden.', purpose: 'De kaart op de pagina tonen.', hosts: [], cookies: [], privacyUrl: null, needsProof: false, head: false, version: expect.stringMatching(/^[0-9a-f]{16}$/) }])
    expect(publicConsentCategories(await activeConsentCategories({} as never), 'en', 'nl')[0]?.label).toBe('Maps')
    setInstalledModuleSwitch(['consent-maps'], [])
    try {
      expect(await activeConsentCategories({} as never)).toEqual([])
    } finally {
      setInstalledModuleSwitch([], [])
    }
  })
})

describe('content security sources', () => {
  it('refuses sources that are not https host names', () => {
    for (const source of ['http://maps.example.com', 'https://maps.example.com/embed', '*', `'unsafe-inline'`, 'https://*']) {
      expect(() => validateModule(testModule('csp-bad', { allowedSources: { site: { frame: [source] } } }))).toThrow(/https:\/\/ host names/)
    }
    expect(() => validateModule(testModule('csp-good', { allowedSources: { site: { frame: ['https://*.maps.example.com'] }, admin: { img: ['https://tiles.example.com:8443'] } }, consent: { exempt: { reason: 'A test of the sources only.' } } }))).not.toThrow()
  })

  it('adds the sources of plugins that are on to the site, and of every plugin to the admin', async () => {
    await loadModules([
      testModule('csp-maps', { allowedSources: { site: { frame: ['https://maps.example.com'], img: ['https://tiles.example.com'] }, admin: { img: ['https://tiles.example.com'] } }, consent: { exempt: { reason: 'A test of the sources only.' } } }),
      testModule('csp-video', { allowedSources: { site: { frame: ['https://video.example.com', 'https://maps.example.com'] } }, consent: { exempt: { reason: 'A test of the sources only.' } } })
    ], { db: unusedDb, migrate: false, modulesDir })
    expect(moduleContentSources('site')).toEqual({ img: ['https://tiles.example.com'], frame: ['https://maps.example.com', 'https://video.example.com'] })
    setInstalledModuleSwitch(['csp-maps', 'csp-video'], ['csp-video'])
    try {
      expect(moduleContentSources('site')).toEqual({ frame: ['https://video.example.com', 'https://maps.example.com'] })
      expect(moduleContentSources('admin')).toEqual({ img: ['https://tiles.example.com'] })
    } finally {
      setInstalledModuleSwitch([], [])
    }
  })
})

describe('one way to register (cleanup step 6)', () => {
  afterEach(async () => {
    await loadModules([], { db: unusedDb, migrate: false, modulesDir })
    clearCollections()
  })

  const kept = { key: 'items', label: 'x', defaultDays: 30, minDays: 7, purge: async () => 0 }

  it('loads the catalog again: what a load registered is forgotten first, not refused as taken', async () => {
    const plugin = testModule('again', { retention: [kept] })
    await loadModules([plugin], { db: unusedDb, migrate: false, modulesDir })
    await loadModules([plugin], { db: unusedDb, migrate: false, modulesDir })
    expect(can({ role: 'editor' }, 'again.items.read' as never)).toBe(true)
    expect(retentionTargets().filter(target => target.key === 'again.items')).toHaveLength(1)
  })

  it('writes keys only SHADE uses short, and registers them under the plugin’s name', async () => {
    expect(() => validateModule(testModule('short', { retention: [{ ...kept, key: 'short.items' }] }))).toThrow(/retention kind "short\.items" must be a short key/)
    expect(() => validateModule(testModule('short', { schedules: [{ name: 'Tidy Up', intervalMs: 1000, run: async () => {} }] }))).toThrow(/schedule "Tidy Up" must be a short key/)
    expect(() => validateModule(testModule('short', { retention: [{ ...kept, defaultDays: 1 }] }))).toThrow(/its default is below its minimum/)
    await loadModules([testModule('short', { retention: [kept] })], { db: unusedDb, migrate: false, modulesDir })
    expect(retentionTargets().map(target => target.key)).toContain('short.items')
  })

  it('refuses a name another plugin registered', async () => {
    const tool = (name: string) => ({ spec: { name, description: 't', action: 'one.items.read' as never, readOnly: true, input: z.object({}), handler: async () => null }, exposure: 'safe-for-ai' as const })
    const one = testModule('one', { mcp: { tools: [tool('one_list')] } })
    await loadModules([one], { db: unusedDb, migrate: false, modulesDir })
    await expect(loadModules([one, testModule('one-more', {
      permissions: { actions: { 'one-more.items.read': [] } as never, grants: { ai: ['one-more.items.read'] as never[] } },
      mcp: { tools: [{ ...tool('one_list'), spec: { ...tool('one_list').spec, action: 'one-more.items.read' as never } }] }
    })], { db: unusedDb, migrate: false, modulesDir })).rejects.toThrow(/MCP tool "one_list" must start with "one_more_"/)
  })

  it('registers the content model with the plugins’ collections, and refuses one that does not fit', async () => {
    const collection = { slug: 'shelf-items', labels: { singular: 'Item', plural: 'Items' }, fields: [{ kind: 'text', name: 'title', label: 'Title' }] } as never
    const tables = { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'shelf-items': { main: {} } } }
    await loadModules([testModule('shelf', { collections: [collection], db: tables })], { db: unusedDb, migrate: false, modulesDir })
    expect(getCollection('shelf-items')?.labels.plural).toBe('Items')
    expect(can({ role: 'admin' }, 'collections.shelf-items.read' as never)).toBe(true)
    // The module owns its collections' actions: they are refused while it is off.
    expect(ownerOf('collections.shelf-items.read')).toEqual({ kind: 'package', name: 'shelf' })
    setInstalledModuleSwitch(['shelf'], [])
    expect(decide({ role: 'admin' }, 'collections.shelf-items.read')).toEqual({ allowed: false, reason: 'switched-off' })
    setInstalledModuleSwitch([], [])
    // Loaded again without it: nothing of it is owned any more.
    await loadModules([], { db: unusedDb, migrate: false, modulesDir })
    expect(ownerOf('collections.shelf-items.read')).toBeUndefined()
    await loadModules([testModule('shelf', { collections: [collection], db: tables })], { db: unusedDb, migrate: false, modulesDir })

    const broken = { slug: 'shelf-items', labels: { singular: 'Item', plural: 'Items' }, fields: [{ kind: 'relation', name: 'owner', label: 'Owner', to: 'nowhere' }] } as never
    await expect(loadModules([testModule('shelf', { collections: [broken], db: tables })], { db: unusedDb, migrate: false, modulesDir }))
      .rejects.toThrow(/The plugins do not fit together/)
  })
})

describe('a plugin acting as itself, with what it declares in uses (decision 0011)', () => {
  afterEach(async () => {
    await loadModules([], { db: unusedDb, migrate: false, modulesDir })
    clearCollections()
  })

  it('gives the plugin’s actor exactly its uses: nothing by default, nothing another plugin declared', async () => {
    await loadModules([
      testModule('reader', { uses: ['content.read', 'media.read', 'reader.items.manage'] as never[] }),
      testModule('quiet')
    ], { db: unusedDb, migrate: false, modulesDir })
    const reader = moduleActor('reader')
    expect(reader).toEqual({ id: '00000000-0000-0000-0000-000000000000', role: 'package', name: 'package:reader', plugin: 'reader' })
    expect(can(reader, 'content.read')).toBe(true)
    expect(can(reader, 'media.read')).toBe(true)
    expect(can(reader, 'reader.items.manage' as never)).toBe(true)
    // Not declared: refused, though an editor may.
    expect(can(reader, 'media.update')).toBe(false)
    expect(can(reader, 'reader.items.read' as never)).toBe(false)
    expect(can({ role: 'editor' }, 'media.update')).toBe(true)
    // Another module's actor holds nothing of it, and a module actor without a module's name nothing at all.
    expect(can(moduleActor('quiet'), 'media.read')).toBe(false)
    expect(can({ role: 'package' }, 'media.read')).toBe(false)
    expect([...moduleGrantsOf('reader')].sort()).toEqual(['content.read', 'media.read', 'reader.items.manage'])
  })

  it('forgets the grants when the catalog loads again without them', async () => {
    await loadModules([testModule('fickle', { uses: ['media.read'] as never[] })], { db: unusedDb, migrate: false, modulesDir })
    expect(can(moduleActor('fickle'), 'media.read')).toBe(true)
    await loadModules([testModule('fickle')], { db: unusedDb, migrate: false, modulesDir })
    expect(can(moduleActor('fickle'), 'media.read')).toBe(false)
  })

  it('can never grant what stays with admins: accounts, roles, tokens, settings, plugins, the logs, private collections, the rest of MCP’s forbidden list', () => {
    const named = ['team.manage', 'team.read', 'tokens.manage', 'settings.update', 'settings.read', 'packages.manage', 'packages.read', 'errors.manage', 'errors.read', 'audit.read', 'private.read', 'programs.read', 'programs.manage']
    // A collection of personal data carries the class `never-module`.
    const privateNotes = ['read', 'create', 'update', 'publish', 'delete'].map(verb => privateAction(verb))
    // Everything MCP never reaches either, but uploading media and asking for a rebuild of the
    // site (a website module's own changes, decision 0012).
    const mcpForbidden = listCoreActions().filter(action => isMcpForbidden(action))
    const mcp = mcpForbidden.filter(action => !['media.upload', 'rebuild.request'].includes(action))
    expect(mcpForbidden.length - mcp.length).toBe(2)
    for (const action of [...named, ...mcp]) {
      expect(mayHold('package', action), action).toBe(false)
      expect(() => validateModule(testModule('greedy', { uses: [action] as never[] })), action).toThrow(`"${action}" can never be granted to a plugin`)
    }
    // The private collection's class (`never-module`) is known once it is registered: the load refuses it then
    // (`setModuleGrants`), and the modules loaded before come back.
    registerCollectionActions([privateCollection])
    for (const action of privateNotes) {
      expect(mayHold('package', action), action).toBe(false)
      expect(() => setModuleGrants('greedy', [action]), action).toThrow(`"${action}" can never be granted to a plugin`)
    }
    // An action SHADE doesn't have, in core's namespaces, is no module's either.
    expect(() => validateModule(testModule('greedy', { uses: ['roles.create'] as never[] }))).toThrow('"roles.create" in uses is not a core action')
    // And `can` refuses them, whatever was set.
    expect(can(moduleActor('greedy'), 'team.manage')).toBe(false)
    // What a module may be granted of core's own actions, for the record.
    expect(listCoreActions().filter(action => mayHold('package', action))).toEqual(['content.read', 'media.read', 'media.upload', 'media.update', 'rebuild.request'])
    // Collections' publish and delete are grantable: the content services are for them.
    for (const action of ['collections.publisher-items.publish', 'collections.publisher-items.delete']) {
      expect(mayHold('package', action), action).toBe(true)
      expect(() => validateModule(testModule('publisher', { uses: [action] as never[] })), action).not.toThrow()
    }
    expect(() => validateModule(testModule('uploader', { uses: ['media.upload'] as never[] }))).not.toThrow()
  })

  it('refuses another plugin’s actions, undeclared own actions, repeats and what is not a list', () => {
    expect(() => validateModule(testModule('nosy', { uses: ['other.items.read'] as never[] }))).toThrow('"other.items.read" in uses is not a core action, a collection\'s or one of the plugin\'s own')
    expect(() => validateModule(testModule('nosy', { uses: ['nosy.secret.read'] as never[] }))).toThrow('"nosy.secret.read" in uses is not one of the plugin\'s own actions')
    expect(() => validateModule(testModule('nosy', { uses: ['media.read', 'media.read'] as never[] }))).toThrow('use "media.read" is declared twice')
    expect(() => validateModule(testModule('nosy', { uses: 'media.read' as never }))).toThrow('uses must be a list of actions')
    expect(() => validateModule(testModule('nosy', { uses: ['collections.nosy-items.burn'] as never[] }))).toThrow('not a core action')
  })

  it('refuses an action SHADE does not know at load, and keeps the plugins loaded before', async () => {
    await loadModules([testModule('steady', { uses: ['media.read'] as never[] })], { db: unusedDb, migrate: false, modulesDir })
    await expect(loadModules([testModule('steady', { uses: ['media.read'] as never[] }), testModule('typo', { uses: ['collections.postz.read'] as never[] })], { db: unusedDb, migrate: false, modulesDir }))
      .rejects.toThrow('Module "typo": "collections.postz.read" in uses is not an action SHADE knows')
    expect(can(moduleActor('steady'), 'media.read')).toBe(true)
    expect(can(moduleActor('typo'), 'media.read')).toBe(false)
  })

  it('grants core’s collections and the plugin’s own, never another plugin’s', async () => {
    const collection = (slug: string) => ({ slug, labels: { singular: 'Item', plural: 'Items' }, fields: [{ kind: 'text', name: 'title', label: 'Title' }] }) as never
    const shelf = testModule('shelf', { collections: [collection('shelf-items')], db: { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'shelf-items': { main: {} } } } as never, uses: ['collections.shelf-items.read', 'media.read'] as never[] })
    await loadModules([shelf], { db: unusedDb, migrate: false, modulesDir })
    expect(can(moduleActor('shelf'), 'collections.shelf-items.read' as never)).toBe(true)
    await expect(loadModules([shelf, testModule('snoop', { uses: ['collections.shelf-items.delete'] as never[] })], { db: unusedDb, migrate: false, modulesDir }))
      .rejects.toThrow('Module "snoop": "collections.shelf-items.delete" in uses is a collection of the shelf plugin')
    // The load before stays.
    expect(can(moduleActor('shelf'), 'collections.shelf-items.read' as never)).toBe(true)
    expect(can(moduleActor('snoop'), 'collections.shelf-items.delete' as never)).toBe(false)
  })

  it('refuses default grants to the package role: no plugin grants every plugin', () => {
    expect(() => validateModule(testModule('lavish', { permissions: { actions: { 'lavish.items.read': [] } as never, grants: { package: ['lavish.items.read'] } as never } })))
      .toThrow('cannot grant to the package role')
  })

  it('leaves uses to plugins with full access: an uploaded plugin may not declare them (platform plan, rule 3)', () => {
    const sandboxed = testModule('boxed', { permissions: undefined, uses: ['media.read'] as never[], server: { routes: [] } })
    expect(() => setUntrustedModules([sandboxed])).toThrow('an untrusted plugin may not have uses')
  })
})

describe('plugins that build on other plugins, and the collections they share (decision 0012)', () => {
  afterEach(() => {
    clearCollections()
    resetPermissions()
  })

  const collection = (slug: string) => ({ slug, labels: { singular: 'Item', plural: 'Items' }, fields: [{ kind: 'text', name: 'title', label: 'Title' }] }) as never
  /** A module with collections of its own, sharing some of them. */
  const provider = (name: string, slugs: string[], shared: string[] = [], version = '1.2.0') => testModule(name, {
    version,
    collections: slugs.map(collection),
    db: { tables: {}, migrationsFolder: 'migrations', collectionTables: Object.fromEntries(slugs.map(slug => [slug, { main: {} }])) } as never,
    ...(shared.length ? { shares: { collections: shared } } : {})
  })

  it('refuses requires that is a list, names no plugin, has a range not within one major version or names itself', () => {
    expect(() => validateModule(testModule('needy', { requires: ['shelf'] as never }))).toThrow(/requires names each plugin with the versions it works with, \{ '<plugin>': '<range>' \} such as \{ 'shelf': '\^1\.0\.0' \}/)
    expect(() => validateModule(testModule('needy', { requires: { Shelf: '^1.0.0' } }))).toThrow('requires "Shelf": not a plugin name')
    expect(() => validateModule(testModule('needy', { requires: { shelf: 'latest' } }))).toThrow('Module "needy" requires "shelf" "latest": a plugin requires another with a range within one major version of it')
    expect(() => validateModule(testModule('needy', { requires: { needy: '^1.0.0' } }))).toThrow('a plugin cannot require itself')
    // Within one major version (decision 0012): an exact version, a caret range (for 0.x within the minor) or a tilde range.
    expect(() => validateModule(testModule('needy', { requires: { 'shelf': '^1.0.0', 'shelf-extra': '~1.2.0', 'shelf-plus': '1.2.0', 'shelf-zero': '^0.2.0' } }))).not.toThrow()
    // Not *, x, an open end or a range across major versions, each refused naming the modules and the rule.
    for (const range of ['*', 'x', '1.x', '>=1.0.0', '>1.0.0', '>=1.0.0 <3.0.0', '1.x || 2.x', '^1.0.0 || ^2.0.0']) {
      expect(() => validateModule(testModule('needy', { requires: { shelf: range } })), range)
        .toThrow(`Module "needy" requires "shelf" "${range}": a plugin requires another with a range within one major version of it, an exact version (1.2.0), ^1.2.0 or ~1.2.0 (decision 0012)`)
    }
  })

  it('refuses to share what is not its own collection or account role, or anything but collections and account roles', () => {
    expect(() => validateModule(provider('shelf', ['shelf-items'], ['posts']))).toThrow('shares.collections: "posts" is not one of the plugin\'s own collections')
    expect(() => validateModule(testModule('shelf', { shares: { accountRoles: ['staff'] } }))).toThrow('shares.accountRoles: "staff" is not one of the plugin\'s own account roles')
    expect(() => validateModule(testModule('shelf', { shares: { accountRoles: ['staff'] }, accounts: { roles: { staff: { can: ['items.read'] } } } }))).not.toThrow()
    expect(() => validateModule(testModule('shelf', { shares: { forms: ['contact'] } as never }))).toThrow('shares.forms: a plugin can share only its collections and its account roles')
    expect(() => validateModule(testModule('shelf', { shares: { collections: 'shelf-items' } as never }))).toThrow('shares.collections must be a list')
    expect(() => validateModule(provider('shelf', ['shelf-items'], ['shelf-items']))).not.toThrow()
  })

  it('refuses a plugin whose required plugin is missing or of another version, naming both, and plugins that require each other', async () => {
    await expect(loadModules([testModule('needy', { requires: { shelf: '^1.0.0' } })], { db: unusedDb, migrate: false, modulesDir }))
      .rejects.toThrow('Module "needy" requires "shelf" ^1.0.0, which is not installed')
    await expect(loadModules([provider('shelf', ['shelf-items'], [], '2.0.0'), testModule('needy', { requires: { shelf: '^1.0.0' } })], { db: unusedDb, migrate: false, modulesDir }))
      .rejects.toThrow('Module "needy" requires "shelf" ^1.0.0, but "shelf" is 2.0.0')
    await expect(loadModules([testModule('hen', { requires: { egg: '^1.0.0' } }), testModule('egg', { requires: { hen: '^1.0.0' } })], { db: unusedDb, migrate: false, modulesDir }))
      .rejects.toThrow('Modules "hen" → "egg" → "hen" require each other in a cycle')
  })

  it('loads the plugins a plugin requires first, whatever order they are given in', async () => {
    const loaded = await loadModules([testModule('top', { requires: { middle: '^1.0.0' } }), testModule('middle', { requires: { base: '^1.0.0' } }), testModule('base'), testModule('apart')], { db: unusedDb, migrate: false, modulesDir })
    expect(loaded.plugins.map(plugin => plugin.name)).toEqual(['base', 'middle', 'top', 'apart'])
  })

  it('counts a plugin as off while a plugin it requires is off', async () => {
    await loadModules([testModule('base'), testModule('top', { requires: { base: '^1.0.0' } })], { db: unusedDb, migrate: false, modulesDir })
    setInstalledModuleSwitch(['base', 'top'], ['top'])
    try {
      expect(isInstalledModuleOn('top')).toBe(false)
      expect(can({ role: 'admin' }, 'top.items.read' as never)).toBe(false)
      setInstalledModuleSwitch(['base', 'top'], ['base', 'top'])
      expect(isInstalledModuleOn('top')).toBe(true)
      expect(can({ role: 'admin' }, 'top.items.read' as never)).toBe(true)
    } finally {
      setInstalledModuleSwitch([], [])
    }
  })

  it('grants a required plugin’s shared collections, never one it does not share, nor any of a plugin not required', async () => {
    const shelf = provider('shelf', ['shelf-items', 'shelf-notes'], ['shelf-items'])
    const reader = testModule('reader', { requires: { shelf: '^1.0.0' }, uses: ['collections.shelf-items.read', 'collections.shelf-items.create'] as never[] })
    await loadModules([reader, shelf], { db: unusedDb, migrate: false, modulesDir })
    expect(can(moduleActor('reader'), 'collections.shelf-items.read' as never)).toBe(true)
    expect(can(moduleActor('reader'), 'collections.shelf-items.create' as never)).toBe(true)
    expect(can(moduleActor('reader'), 'collections.shelf-items.delete' as never)).toBe(false)
    expect(can(moduleActor('reader'), 'collections.shelf-notes.read' as never)).toBe(false)

    const notes = testModule('reader', { requires: { shelf: '^1.0.0' }, uses: ['collections.shelf-notes.read'] as never[] })
    await expect(loadModules([shelf, notes], { db: unusedDb, migrate: false, modulesDir }))
      .rejects.toThrow('Module "reader": "collections.shelf-notes.read" in uses is a collection of the shelf plugin, which shelf does not share (shares.collections)')
    const stranger = testModule('stranger', { uses: ['collections.shelf-items.read'] as never[] })
    await expect(loadModules([shelf, stranger], { db: unusedDb, migrate: false, modulesDir }))
      .rejects.toThrow('Module "stranger": "collections.shelf-items.read" in uses is a collection of the shelf plugin, which it does not require')
  })

  it('leaves out, for the API’s start, a plugin whose requirements are not met, and the plugins that build on it', () => {
    const met = withRequirementsMet([
      testModule('base', { version: '2.0.0' }),
      testModule('middle', { requires: { base: '^1.0.0' } }),
      testModule('top', { requires: { middle: '^1.0.0' } }),
      testModule('apart')
    ])
    expect(met.plugins.map(plugin => plugin.name)).toEqual(['base', 'apart'])
    expect(met.leftOut.map(({ plugin, problem }) => [plugin.name, problem])).toEqual([
      ['middle', 'Module "middle" requires "base" ^1.0.0, but "base" is 2.0.0'],
      ['top', 'Module "top" requires "middle" ^1.0.0, which was left out']
    ])
  })

  it('leaves out, for the API’s start, a plugin granted a collection its required plugin no longer shares, or of a plugin it does not require, instead of refusing every plugin', async () => {
    // shelf 1.3.0 stopped sharing shelf-items; reader, installed against 1.2.0, still uses it; above reader, another.
    const shelf = provider('shelf', ['shelf-items'], [], '1.3.0')
    const reader = testModule('reader', { requires: { shelf: '^1.0.0' }, uses: ['collections.shelf-items.read'] as never[] })
    const top = testModule('top', { requires: { reader: '^1.0.0' } })
    const stranger = testModule('stranger', { uses: ['collections.shelf-items.read'] as never[] })
    const met = withRequirementsMet([shelf, reader, top, stranger, testModule('apart')])
    expect(met.plugins.map(plugin => plugin.name)).toEqual(['shelf', 'apart'])
    expect(met.leftOut.map(({ plugin, problem }) => [plugin.name, problem])).toEqual([
      ['reader', 'Module "reader": "collections.shelf-items.read" in uses is a collection of the shelf plugin, which shelf does not share (shares.collections)'],
      ['stranger', `Module "stranger": "collections.shelf-items.read" in uses is a collection of the shelf plugin, which it does not require; a plugin may only be granted core's collections, its own and those shared by a plugin it requires`],
      ['top', 'Module "top" requires "reader" ^1.0.0, which was left out']
    ])
    // What is kept loads.
    await expect(loadModules(met.plugins, { db: unusedDb, migrate: false, modulesDir })).resolves.toBeTruthy()
  })

  it('leaves out, for the API’s start, a plugin granted a collection its required plugin no longer has at all', async () => {
    // shelf 1.4.0 dropped shelf-items; reader still uses it. Its grants name an action no module has, which would stop
    // the API at start (setModuleGrants), so reader is left out instead.
    const shelf = provider('shelf', [], [], '1.4.0')
    const reader = testModule('reader', { requires: { shelf: '^1.0.0' }, uses: ['collections.shelf-items.read'] as never[] })
    const met = withRequirementsMet([shelf, reader])
    expect(met.plugins.map(plugin => plugin.name)).toEqual(['shelf'])
    expect(met.leftOut.map(({ plugin, problem }) => [plugin.name, problem])).toEqual([
      ['reader', 'Module "reader": "collections.shelf-items.read" in uses is a collection of the shelf plugin, which shelf no longer has']
    ])
    await expect(loadModules(met.plugins, { db: unusedDb, migrate: false, modulesDir })).resolves.toBeTruthy()
    // The longest required name owns the slug: shelf-extra-items is shelf-extra's, not shelf's.
    const both = testModule('reader', { requires: { 'shelf': '^1.0.0', 'shelf-extra': '^1.0.0' }, uses: ['collections.shelf-extra-items.read'] as never[] })
    expect(sharedUseProblems([shelf, provider('shelf-extra', [], [], '1.0.0'), both]).map(entry => entry.problem)).toEqual([
      'Module "reader": "collections.shelf-extra-items.read" in uses is a collection of the shelf-extra plugin, which shelf-extra no longer has'
    ])
  })

  it('reads requires by its own entries only: a plugin named constructor is required by no one unless named', () => {
    const plugins = [testModule('constructor'), testModule('reader'), testModule('top', { requires: { reader: '^1.0.0' } })]
    expect(modulesRequiring(plugins, 'constructor')).toEqual([])
    expect(modulesRequiring(plugins, 'reader')).toEqual(['top'])
    expect(requiresModule(plugins[1]!, 'constructor')).toBe(false)
    // Its shared collections are granted only to modules that require it.
    const owner = provider('constructor', ['constructor-items'], ['constructor-items'])
    const account = testModule('reader', { uses: ['collections.constructor-items.read'] as never[] })
    expect(sharedUseProblems([owner, account]).map(entry => entry.plugin)).toEqual(['reader'])
  })

  it('leaves requires and shares to plugins with full access: an uploaded plugin may not declare them', () => {
    expect(() => setUntrustedModules([testModule('boxed', { permissions: undefined, requires: { base: '^1.0.0' }, server: { routes: [] } })])).toThrow('an untrusted plugin may not have requires')
    expect(() => setUntrustedModules([testModule('boxed', { permissions: undefined, shares: { collections: [] }, server: { routes: [] } })])).toThrow('an untrusted plugin may not have shares')
  })
})

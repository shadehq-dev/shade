import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { pgTable, serial, text } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isMcpForbidden, MCP_TOOLS } from '../../../features/ai/server/mcp/tools.ts'
import { createTestDatabase } from '../../../kernel/db/testing.ts'
import { can, decide, listActions, listCoreActions, mayHold, ownerOf, pluginGrantsOf, resetPermissions, setPluginGrants } from '../../../kernel/permissions.ts'
import { registerCollectionActions } from '../../../features/entries/shared/permissions.ts'
import { privateAction, privateCollection } from '../../testing/fixtures/private-collection.ts'
import { pluginActor } from '../../../kernel/actor.ts'
import type { PluginRoute, ShadePlugin } from '../../../kernel/plugins/define.ts'
// Through the entry that loads every feature's manifest part first, as the API does.
import { activeMcpTools, loadPlugins, matchPluginRoute, pluginContentSources, setUntrustedPlugins, validatePlugin } from '../../../exports/plugins-all.ts'
import { isPluginOn, setPluginSwitch } from '../../../kernel/plugins/switch.ts'
import { pluginsRequiring, requiresPlugin, sharedUseProblems, withRequirementsMet } from '../../../kernel/plugins/requires.ts'
import { capabilityWords, derivedLinesOf, resolveCapabilities } from '../../../kernel/plugins/capabilities/index.ts'
import { withProcessDefaults } from '../../../kernel/processes/supervisor.ts'
import { registerRetention, retentionTargets, unregisterRetention } from '../../../features/retention/server/retention.ts'
import { clearCollections, getCollection } from '../../../features/entries/shared/index.ts'
import { activeConsentCategories, publicConsentCategories } from '../../../features/consent/server/consent.ts'
import { setPluginMessages } from '../../../kernel/messages.ts'
import { contactReference, accountReference } from '../../../plugin-sdk/server.ts'

const pluginsDir = fileURLToPath(new URL('../../testing/fixtures/plugins', import.meta.url))
const unusedDb = {} as never

/** A small valid plugin; tests break one rule at a time. Names are unique per test (registries are global). */
function testPlugin(name: string, extra: Partial<ShadePlugin> = {}): ShadePlugin {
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

/** A retention kind, as plugins declare it. */
const retentionKind = { key: 'items', label: 'x', defaultDays: 30, minDays: 7, purge: async () => 0 }

afterEach(() => resetPermissions())

describe('validatePlugin', () => {
  it('rejects a name that is not kebab-case or collides with a core namespace (media, collections, …)', () => {
    expect(() => validatePlugin(testPlugin('Bad_Name'))).toThrow(/kebab-case/)
    expect(() => validatePlugin(testPlugin('media'))).toThrow(/reserved/)
    expect(() => validatePlugin(testPlugin('collections'))).toThrow(/reserved/)
    // Core's parts and built-in collections too (architecture review, bug 4); the website's parts are its plugin's.
    for (const name of ['accounts', 'consent', 'privacy', 'retention', 'data', 'ai', 'queue', 'webhook']) {
      expect(() => validatePlugin(testPlugin(name)), name).toThrow(/reserved/)
    }
    // The forms plugin may take its own name: core keeps no form builder.
    expect(() => validatePlugin(testPlugin('forms'))).not.toThrow()
    // The areas for managing plugins under /api/plugins, next to the plugins' own routes (cleanup step 7b).
    for (const name of ['catalog', 'packages', 'untrusted']) expect(() => validatePlugin(testPlugin(name)), name).toThrow(/reserved/)
    // The account API's prefix, and the visitor API's before it.
    for (const name of ['account', 'visitor']) expect(() => validatePlugin(testPlugin(name)), name).toThrow(/reserved/)
  })

  it('rejects tables not prefixed with <snake_name>_', () => {
    const table = pgTable('items', { id: serial('id').primaryKey() })
    expect(() => validatePlugin(testPlugin('my-shop', { db: { tables: { table }, migrationsFolder: 'migrations' } })))
      .toThrow(/table "items" must start with "my_shop_"/)
  })

  it('rejects admin pages outside /plugins/<name>/', () => {
    expect(() => validatePlugin(testPlugin('my-shop', { admin: { pages: [{ path: '/orders', file: 'src/admin/Orders.vue' }] } })))
      .toThrow(/admin page "\/orders"/)
  })

  it('rejects actions outside the plugin namespace and grants of foreign actions', () => {
    expect(() => validatePlugin(testPlugin('my-shop', { permissions: { actions: { 'pages.publish': [] } as never } }))).toThrow(/must start with "my-shop."/)
    expect(() => validatePlugin(testPlugin('my-shop', {
      permissions: { actions: { 'my-shop.items.read': [] } as never, grants: { editor: ['pages.publish'] as never[] } }
    }))).toThrow(/not one of the plugin's own actions/)
  })

  it('rejects a team role naming a core action, another plugin\'s action or another plugin\'s role (plugin roles)', () => {
    const withRoles = (roles: unknown) => testPlugin('my-shop', { permissions: { actions: { 'my-shop.items.read': [], 'my-shop.items.manage': [] } as never, roles: roles as never } })
    expect(() => validatePlugin(withRoles({
      manager: { label: 'Manager', required: ['my-shop.items.read', { action: 'team.roles.give', roles: ['manager', 'clerk'] }], actions: ['my-shop.items.manage'] },
      clerk: { label: 'Clerk', required: ['my-shop.items.read'] }
    }))).not.toThrow()
    // Core's actions, the team's above all, never reach a plugin's role.
    for (const action of ['media.delete', 'team.manage', 'settings.update']) {
      expect(() => validatePlugin(withRoles({ clerk: { label: 'Clerk', required: [action] } })), action).toThrow(`"${action}" in required is not one of the plugin's own actions`)
      expect(() => validatePlugin(withRoles({ clerk: { label: 'Clerk', actions: [action] } })), action).toThrow(`"${action}" in actions is not one of the plugin's own actions`)
    }
    expect(() => validatePlugin(withRoles({ clerk: { label: 'Clerk', actions: ['other-shop.items.read'] } }))).toThrow('"other-shop.items.read" in actions is not one of the plugin\'s own actions')
    // The roles a role gives (`team.roles.give` in `required`, decision 0010 point 3) are the plugin's own only, never
    // a core role, a custom role or another plugin's.
    for (const other of ['admin', 'editor', 'blog-editor', 'other-shop.manager', 'other-shop.clerk', 'other-shop:clerk']) {
      expect(() => validatePlugin(withRoles({ boss: { label: 'Boss', required: [{ action: 'team.roles.give', roles: [other] }] } })), other).toThrow(`"${other}" in team.roles.give is not one of the plugin's own roles`)
    }
    expect(() => validatePlugin(withRoles({ boss: { label: 'Boss', required: [{ action: 'team.roles.give', roles: ['boss'] }] } }))).not.toThrow()
    // Only in `required`, only that grant, and naming roles; `manages` was its name until batch K2, and is refused.
    expect(() => validatePlugin(withRoles({ boss: { label: 'Boss', manages: ['boss'] } }))).toThrow('"manages" is not a part of a role')
    for (const required of [[{ action: 'team.manage' }], [{ action: 'team.roles.give' }], [{ action: 'team.roles.give', roles: ['boss'], fields: {} }], [{ action: 'team.roles.give', roles: ['boss'] }, { action: 'team.roles.give', roles: ['boss'] }]]) {
      expect(() => validatePlugin(withRoles({ boss: { label: 'Boss', required } })), JSON.stringify(required)).toThrow('required must be a list of the plugin\'s actions')
    }
    expect(() => validatePlugin(withRoles({ boss: { label: 'Boss', actions: [{ action: 'team.roles.give', roles: ['boss'] }] } }))).toThrow('actions must be a list of the plugin\'s actions')
    expect(() => validatePlugin(withRoles({ Boss: { label: 'Boss' } }))).toThrow('must be a short key')
    expect(() => validatePlugin(withRoles({ boss: { required: [] } }))).toThrow('needs a label')
    expect(() => validatePlugin(withRoles({ boss: { label: 'Boss', grants: ['team.manage'] } }))).toThrow('"grants" is not a part of a role')
    expect(() => validatePlugin(withRoles(['boss']))).toThrow('permissions.roles must be an object')
  })

  it('rejects safe-for-ai MCP tools whose action is not granted to ai or is forbidden', () => {
    expect(() => validatePlugin(testPlugin('my-shop', { mcp: { tools: [tool('my_shop_manage', 'my-shop.items.manage', false)] } })))
      .toThrow(/not granted to ai/)
    expect(() => validatePlugin(testPlugin('my-shop', { mcp: { tools: [tool('my_shop_publish', 'collections.pages.publish', false)] } })))
      .toThrow(/never allowed over MCP/)
    expect(() => validatePlugin(testPlugin('my-shop', { mcp: { tools: [tool('list_pages', 'my-shop.items.read')] } })))
      .toThrow(/must start with "my_shop_"/)
    expect(() => validatePlugin(testPlugin('my-shop', { mcp: { tools: [tool('my_shop_list', 'my-shop.items.read')] } }))).not.toThrow()
  })

  it('lets a safe-for-ai MCP tool delete from the plugin\'s own collection that says aiDeletes, and never publish', () => {
    const collection = (aiDeletes: boolean) => ({ slug: 'my-shop-parts', labels: { singular: 'Part', plural: 'Parts' }, fields: [{ kind: 'text', name: 'title', label: 'Title' }], ...(aiDeletes ? { aiDeletes: true } : {}), access: { editor: ['read', 'create', 'update', 'publish', 'delete'], ai: ['read', 'delete'] } })
    const withTool = (aiDeletes: boolean, action: string) => testPlugin('my-shop', { collections: [collection(aiDeletes)] as never, mcp: { tools: [tool('my_shop_remove', action, false)] } })
    // What validating says of the tool (the fixture's collection has no tables, which is refused on its own).
    const said = (plugin: ReturnType<typeof withTool>) => {
      try {
        validatePlugin(plugin)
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
    expect(() => validatePlugin(testPlugin('my-shop', { mcp: { tools: [tool('my_shop_rename', 'my-shop.items.read', false)] } })))
      .toThrow(/writes but its action "my-shop.items.read" is a read/)
  })

  it('rejects duplicate method + path routes', () => {
    const handler = async () => null
    expect(() => validatePlugin(testPlugin('my-shop', {
      server: { routes: [{ method: 'GET', path: '/a', handler }, { method: 'GET', path: '/a', handler }] }
    }))).toThrow(/declared twice/)
  })

  it('takes a route as personal (a session only, never a token) on session routes only (D7)', () => {
    const handler = async () => null
    expect(() => validatePlugin(testPlugin('my-shop', { server: { routes: [{ method: 'GET', path: '/export.csv', personal: true, handler }] } }))).not.toThrow()
    expect(() => validatePlugin(testPlugin('my-shop', {
      server: { routes: [{ method: 'GET', path: '/export.csv', auth: 'token', personal: true, handler }] }
    }))).toThrow(/only a session route is personal/)
    expect(() => validatePlugin(testPlugin('my-shop', {
      server: { routes: [{ method: 'GET', path: '/export.csv', auth: 'public', personal: true, rateLimit: { limit: 10, windowMs: 60_000, key: 'ip' }, handler }] }
    }))).toThrow(/only a session route is personal/)
  })

  it('allows cross-origin answers on public routes only (decision 0013)', () => {
    const handler = async () => null
    expect(() => validatePlugin(testPlugin('my-shop', {
      server: { routes: [{ method: 'GET', path: '/script.js', auth: 'session', crossOrigin: true, handler }] }
    }))).toThrow(/only public routes may be cross-origin/)
    expect(() => validatePlugin(testPlugin('my-shop', {
      server: { routes: [{ method: 'GET', path: '/script.js', auth: 'public', crossOrigin: true, rateLimit: { limit: 600, windowMs: 60_000, key: 'ip' }, handler }] }
    }))).not.toThrow()
  })

  it('makes public and account GET routes that say what they answer live, never cached ones, and gives the plugin the realtime capability (decision 0014 point 11)', () => {
    const handler = async () => ({ status: 'paid' })
    const limit = { limit: 60, windowMs: 60_000, key: 'ip' } as const
    const answer = z.object({ status: z.string() })
    const topic = () => 'order:1'
    const plugin = (route: Partial<PluginRoute>) => testPlugin('my-shop', { server: { routes: [{ method: 'GET', path: '/status', handler, ...route } as PluginRoute] } })
    expect(() => validatePlugin(plugin({ auth: 'public', rateLimit: limit, answer, realtime: topic }))).not.toThrow()
    expect(() => validatePlugin(plugin({ auth: 'account', answer, realtime: topic }))).not.toThrow()
    for (const auth of ['session', 'token'] as const) {
      expect(() => validatePlugin(plugin({ auth, realtime: topic }))).toThrow(/route GET \/status: only public and account GET routes have realtime updates/)
    }
    expect(() => validatePlugin(plugin({ method: 'POST', auth: 'public', rateLimit: limit, answer, realtime: topic }))).toThrow(/only public and account GET routes have realtime updates/)
    expect(() => validatePlugin(plugin({ auth: 'public', rateLimit: limit, realtime: topic }))).toThrow(/a realtime route says what it answers/)
    expect(() => validatePlugin(plugin({ auth: 'public', rateLimit: limit, answer, realtime: topic, cache: { maxAgeSeconds: 60 } }))).toThrow(/a realtime route is never cached/)
    expect(() => validatePlugin(plugin({ auth: 'public', rateLimit: limit, answer, realtime: 'order' as never }))).toThrow(/realtime must be a function/)
    expect(derivedLinesOf(plugin({ auth: 'public', rateLimit: limit, answer, realtime: topic }), 'realtime')).toEqual(['GET /status'])
    expect(derivedLinesOf(plugin({ auth: 'public', rateLimit: limit, answer }), 'realtime')).toEqual([])
  })

  it('takes a cache on public GET routes only, never on account, session or token routes, and at most a day (decision 0013 point 18)', () => {
    const handler = async () => null
    const limit = { limit: 600, windowMs: 60_000, key: 'ip' } as const
    const plugin = (route: Partial<PluginRoute>) => testPlugin('my-shop', { server: { routes: [{ method: 'GET', path: '/card.svg', handler, ...route } as PluginRoute] } })
    expect(() => validatePlugin(plugin({ auth: 'public', rateLimit: limit, cache: { maxAgeSeconds: 300, staleWhileRevalidateSeconds: 86_400 } }))).not.toThrow()
    expect(() => validatePlugin(plugin({ auth: 'public', rateLimit: limit, cache: { maxAgeSeconds: 86_400 } }))).not.toThrow()
    // A route that knows who is calling is never public, whatever it declares.
    for (const auth of ['account', { account: 'cards.read' }, 'session', 'token'] as const) {
      expect(() => validatePlugin(plugin({ auth, cache: { maxAgeSeconds: 60 } })), JSON.stringify(auth)).toThrow(/route GET \/card\.svg: only public GET routes may be cached/)
    }
    expect(() => validatePlugin(plugin({ auth: 'public', rateLimit: limit, cache: { maxAgeSeconds: 60 } }))).not.toThrow()
    expect(() => validatePlugin(plugin({ method: 'POST', auth: 'public', rateLimit: limit, cache: { maxAgeSeconds: 60 } }))).toThrow(/only public GET routes may be cached/)
    // Whole seconds from 1 to a day, and nothing else in it.
    for (const cache of [{ maxAgeSeconds: 0 }, { maxAgeSeconds: 86_401 }, { maxAgeSeconds: 1.5 }, { maxAgeSeconds: '60' }, {}]) {
      expect(() => validatePlugin(plugin({ auth: 'public', rateLimit: limit, cache: cache as never })), JSON.stringify(cache)).toThrow(/cache\.maxAgeSeconds must be a whole number of seconds from 1 to 86400/)
    }
    expect(() => validatePlugin(plugin({ auth: 'public', rateLimit: limit, cache: { maxAgeSeconds: 60, staleWhileRevalidateSeconds: 86_401 } }))).toThrow(/cache\.staleWhileRevalidateSeconds/)
    expect(() => validatePlugin(plugin({ auth: 'public', rateLimit: limit, cache: { maxAgeSeconds: 60, private: true } as never }))).toThrow(/cache has keys SHADE does not know: private/)
    expect(() => validatePlugin(plugin({ auth: 'public', rateLimit: limit, cache: 60 as never }))).toThrow(/cache must be \{ maxAgeSeconds, staleWhileRevalidateSeconds\? \}/)
  })

  it('takes a body limit of its own on session routes only, a whole number up to 10 MB (batch E5)', () => {
    const handler = async () => null
    const routes = (...list: NonNullable<ShadePlugin['server']>['routes']) => ({ server: { routes: list } })
    expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'POST', path: '/files', bodyLimit: 6 * 1024 * 1024, handler })))).not.toThrow()
    expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'POST', path: '/files', auth: 'token', bodyLimit: 1024, handler }))))
      .toThrow(/POST \/files: bodyLimit is for session routes only/)
    for (const bodyLimit of [0, 1.5, 10 * 1024 * 1024 + 1, '1024' as never]) {
      expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'POST', path: '/files', bodyLimit, handler }))), String(bodyLimit)).toThrow(/bodyLimit must be a whole number of bytes from 1 to/)
    }
  })

  it('requires a rate limit on public routes, counted by what callers cannot change, with a real limit and window (decision 0009)', () => {
    const handler = async () => null
    const routes = (...list: NonNullable<ShadePlugin['server']>['routes']) => ({ server: { routes: list } })
    expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'GET', path: '/stock', auth: 'public', handler }))))
      .toThrow(/GET \/stock: a public route needs a rate limit/)
    expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'GET', path: '/stock', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'account' }, handler }))))
      .toThrow(/only account routes can be limited per account/)
    expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'GET', path: '/mine', auth: 'session', rateLimit: { limit: 60, windowMs: 60_000, key: 'account' }, handler }))))
      .toThrow(/only account routes can be limited per account/)
    // A public route counts per IP only: a caller sending a new token each time would otherwise have no limit.
    expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'GET', path: '/stock', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'token' }, handler }))))
      .toThrow(/GET \/stock: a public route's rate limit counts per ip, not "token"/)
    expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'GET', path: '/mine', auth: 'account', rateLimit: { limit: 60, windowMs: 60_000, key: 'token' }, handler }))))
      .toThrow(/GET \/mine: an account route's rate limit counts per ip or account, not "token"/)
    // A limit that limits nothing: zero, negative, fractional, endless, or a window under a second.
    for (const [limit, windowMs] of [[0, 60_000], [-1, 60_000], [1.5, 60_000], [Infinity, 60_000], [Number.NaN, 60_000]]) {
      expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'GET', path: '/stock', auth: 'public', rateLimit: { limit: limit!, windowMs: windowMs!, key: 'ip' }, handler }))), String(limit))
        .toThrow(/rateLimit\.limit must be a whole number of at least 1/)
    }
    for (const windowMs of [0, 999, -60_000, 1500.5, Infinity]) {
      expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'GET', path: '/stock', auth: 'account', rateLimit: { limit: 5, windowMs, key: 'account' }, handler }))), String(windowMs))
        .toThrow(/rateLimit\.windowMs must be a whole number of at least 1000/)
    }
    expect(() => validatePlugin(testPlugin('my-shop', routes(
      { method: 'GET', path: '/stock', auth: 'public', rateLimit: { limit: 1, windowMs: 1000, key: 'ip' }, handler },
      { method: 'GET', path: '/mine', auth: 'account', rateLimit: { limit: 30, windowMs: 60_000, key: 'ip' }, handler },
      { method: 'GET', path: '/admin', auth: 'token', rateLimit: { limit: 30, windowMs: 60_000, key: 'token' }, handler }
    )))).not.toThrow()
    // An account route gets the default limit when it declares none.
    expect(() => validatePlugin(testPlugin('my-shop', routes(
      { method: 'GET', path: '/mine', auth: 'account', handler },
      { method: 'POST', path: '/mine', auth: 'account', rateLimit: { limit: 5, windowMs: 60_000, key: 'account' }, handler }
    )))).not.toThrow()
  })

  it('rejects an auth mode it does not know, and an account route that is a webhook', () => {
    const handler = async () => null
    expect(() => validatePlugin(testPlugin('my-shop', { server: { routes: [{ method: 'GET', path: '/x', auth: 'visitors' as never, handler }] } })))
      .toThrow(/auth "visitors" is not one of session, token, public, account/)
    expect(() => validatePlugin(testPlugin('my-shop', { server: { routes: [{ method: 'POST', path: '/hook', auth: 'account', webhook: { scheme: 'hmac', header: 'x-signature', secret: 'secret' }, handler }] } })))
      .toThrow(/an account route cannot be a webhook/)
  })

  it('refuses a webhook route SHADE cannot check: an unknown scheme, hmac without its header, headers on a scheme that has its own, secrets not named, idempotent (decision 0002 point 9.9)', () => {
    const handler = async () => null
    const settings = { fields: [{ kind: 'text' as const, name: 'signing', label: 'Signing secret' }, { kind: 'text' as const, name: 'signingBefore', label: 'Previous signing secret' }], secrets: ['signing', 'signingBefore'] }
    const hook = (webhook: unknown, extra: Record<string, unknown> = {}) => testPlugin('my-shop', { settings, server: { routes: [{ method: 'POST', path: '/hook', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' }, webhook: webhook as never, handler, ...extra }] } })
    expect(() => validatePlugin(hook({ scheme: 'stripe', secret: 'signing', previousSecret: 'signingBefore' }))).not.toThrow()
    expect(() => validatePlugin(hook({ scheme: 'hmac', header: 'x-signature', deliveryIdHeader: 'x-delivery', secret: 'signing' }))).not.toThrow()
    expect(() => validatePlugin(hook({ scheme: 'paypal', secret: 'signing' }))).toThrow(/webhook.scheme must be one of hmac, stripe, standard/)
    expect(() => validatePlugin(hook({ header: 'x-signature', secret: 'signing' }))).toThrow(/webhook.scheme must be one of/)
    expect(() => validatePlugin(hook({ scheme: 'hmac', secret: 'signing' }))).toThrow(/an hmac webhook names the header of its signature/)
    expect(() => validatePlugin(hook({ scheme: 'standard', header: 'x-signature', secret: 'signing' }))).toThrow(/only an hmac webhook names its headers/)
    expect(() => validatePlugin(hook({ scheme: 'standard', secret: '' }))).toThrow(/webhook.secret must name a secret setting/)
    expect(() => validatePlugin(hook({ scheme: 'standard', secret: 'signing', previousSecret: 'signing' }))).toThrow(/webhook.previousSecret must name another secret setting/)
    expect(() => validatePlugin(hook({ scheme: 'standard', secret: 'signing' }, { idempotent: true }))).toThrow(/a webhook route is not idempotent by Idempotency-Key/)
    // Both secrets are sealed secret settings, never plain ones.
    expect(() => validatePlugin(hook({ scheme: 'standard', secret: 'signing', previousSecret: 'region' }))).toThrow(/webhook route \/hook: "region" is not a secret setting/)
  })

  it('takes what a visitor route says it answers only when a page can show it (decision 0015)', () => {
    const handler = async () => null
    const route = (answer: unknown, auth: 'account' | 'session' = 'account') => testPlugin('my-shop', { server: { routes: [{ method: 'GET', path: '/x', auth, answer: answer as z.ZodType, handler }] } })
    expect(() => validatePlugin(route(z.object({ days: z.array(z.object({ label: z.string(), free: z.number().int(), more: z.url().optional() })), note: z.string().nullable() })))).not.toThrow()
    expect(() => validatePlugin(route(z.object({ x: z.string() }), 'session'))).toThrow(/only public and account routes say what they answer/)
    expect(() => validatePlugin(route({ type: 'object' }))).toThrow(/answer must be a zod schema/)
    expect(() => validatePlugin(route(z.union([z.string(), z.number()])))).toThrow(/one of several types/)
    expect(() => validatePlugin(route(z.object({ when: z.date() })))).toThrow(/can't be described/)
    expect(() => validatePlugin(route(z.object({ constructor: z.string() })))).toThrow(/a field "constructor" bindings can't read/)
    expect(() => validatePlugin(route(z.record(z.string(), z.string())))).toThrow(/fields that aren't named/)
  })

  it('refuses a table referring to accounts unless a personal data source erases it (decision 0009)', () => {
    const notes = pgTable('my_shop_notes', { id: serial('id').primaryKey(), accountId: accountReference('account_id').notNull() })
    const db = { tables: { notes }, migrationsFolder: 'migrations' }
    const source = { key: 'notes', label: 'x', find: async () => [], erase: async () => 0 }
    expect(() => validatePlugin(testPlugin('my-shop', { db }))).toThrow(/table "my_shop_notes" refers to accounts/)
    // Listed nowhere, or only in a source that keeps its records, is not enough.
    expect(() => validatePlugin(testPlugin('my-shop', { db, personalData: [source] }))).toThrow(/refers to accounts/)
    expect(() => validatePlugin(testPlugin('my-shop', { db, personalData: [{ key: 'notes', label: 'x', find: async () => [], keepReason: 'x', tables: [notes] }] })))
      .toThrow(/refers to accounts/)
    expect(() => validatePlugin(testPlugin('my-shop', { db, personalData: [{ ...source, tables: [notes] }] }))).not.toThrow()
    // A table without an account column needs nothing.
    const items = pgTable('my_shop_items', { id: serial('id').primaryKey() })
    expect(() => validatePlugin(testPlugin('my-shop', { db: { tables: { items }, migrationsFolder: 'migrations' } }))).not.toThrow()
  })

  it('refuses a table referring to contacts unless a personal data source erases it (decision 0002 point 24)', () => {
    const orders = pgTable('my_shop_orders', { id: serial('id').primaryKey(), contactId: contactReference('contact_id').notNull() })
    const db = { tables: { orders }, migrationsFolder: 'migrations' }
    expect(() => validatePlugin(testPlugin('my-shop', { db }))).toThrow(/table "my_shop_orders" refers to contacts/)
    // A source that keeps everything is not enough; one that erases (and keeps the rest) is.
    expect(() => validatePlugin(testPlugin('my-shop', { db, personalData: [{ key: 'orders', label: 'x', find: async () => [], keepReason: 'x', tables: [orders] }] })))
      .toThrow(/refers to contacts/)
    expect(() => validatePlugin(testPlugin('my-shop', { db, personalData: [{ key: 'orders', label: 'x', find: async () => [], erase: async () => 0, keepReason: 'x', tables: [orders] }] })))
      .not.toThrow()
  })

  it('rejects collection slugs without the plugin prefix and lists every problem at once', () => {
    const error = (() => {
      try {
        validatePlugin(testPlugin('my-shop', { collections: [{ slug: 'products' } as never], schedules: [{ name: 'Tidy Up', intervalMs: 1000, run: async () => {} }] }))
      } catch (thrown) {
        return (thrown as Error).message
      }
    })()
    expect(error).toMatch(/collection "products"/)
    expect(error).toMatch(/schedule "Tidy Up"/)
  })

  it('rejects collections without their generated tables (decision 0011)', () => {
    const collection = { slug: 'my-shop-items' } as never
    expect(() => validatePlugin(testPlugin('my-shop', { collections: [collection] }))).toThrow(/"my-shop-items" has no tables: run shade-plugin collections/)
    expect(() => validatePlugin(testPlugin('my-shop', {
      collections: [collection],
      db: { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'my-shop-items': { main: {} } } }
    }))).not.toThrow()
  })
})

describe('validatePlugin: one problem at a time', () => {
  /** The lines `validatePlugin` lists for a plugin, in order; empty when it is valid. */
  function problemsOf(plugin: ShadePlugin, trust?: 'trusted' | 'untrusted'): string[] {
    try {
      validatePlugin(plugin, trust)
      return []
    } catch (error) {
      return (error as Error).message.split('\n- ').slice(1)
    }
  }

  const claim = (key: string) => `"${key}" is not allowed: SHADE decides whether a plugin is trusted, never the plugin`
  const actionsMessage = 'permissions.actions must name each action with its classes: { "<plugin>.<action>": [] }'

  const cases: ReadonlyArray<readonly [string, ShadePlugin, string[]]> = [
    ['a name whose tables would start like a core table', testPlugin('error-log'), ['name "error-log" is reserved by core: its tables would start like core\'s error_log']],
    ['a manifest that claims trust: listed once, not also as an unknown part', testPlugin('claims-trust', { trust: 'trusted' } as never), [claim('trust')]],
    ['a manifest that claims approval', testPlugin('claims-approval', { approval: { id: 'a1' } } as never), [claim('approval')]],
    ['permissions.actions as a list', testPlugin('actions-list', { permissions: { actions: [] } as never }), [actionsMessage]],
    ['permissions.actions as null', testPlugin('actions-null', { permissions: { actions: null } as never }), [actionsMessage]],
    ['permissions.actions as text: once, not a problem per character', testPlugin('actions-text', { permissions: { actions: 'actions-text.read' } as never }), [actionsMessage]],
    ['a route path without a leading slash', testPlugin('route-slash', { server: { routes: [{ method: 'GET', path: 'items', handler: async () => [] }] } }), ['route "items" must start with /']],
    ['a grant that is not one of the plugin’s own actions', testPlugin('grant-other', { permissions: { actions: { 'grant-other.items.read': [] } as never, grants: { editor: ['media.read'] as never[] } } }), ['grant of "media.read" to editor is not one of the plugin\'s own actions']]
  ]

  it.each(cases)('lists %s', (_label, plugin, problems) => {
    expect(problemsOf(plugin)).toEqual(problems)
  })

  it('takes the plugin’s trust from the caller only, never from its own `sandbox`, which a trusted plugin may not set', () => {
    const processes = [{ name: 'tick', run: async () => {} }] as never
    const refusal = 'processes are for trusted plugins only: an untrusted plugin cannot keep work running'
    const sandboxClaim = '"sandbox" is not allowed: SHADE sets it for sandbox packages only, never the plugin'
    for (const trust of [undefined, 'trusted'] as const) {
      const problems = problemsOf(testPlugin(`boxed-${trust ?? 'default'}`, { sandbox: true, processes } as never), trust)
      expect(problems).toContain(sandboxClaim)
      expect(problems).not.toContain(refusal)
    }
    expect(problemsOf(testPlugin('plain-untrusted', { processes } as never), 'untrusted')).toContain(refusal)
    expect(problemsOf(testPlugin('boxed-untrusted', { sandbox: true, processes } as never), 'untrusted')).not.toContain(sandboxClaim)
  })

  it('skips a role granted nothing', () => {
    const grants = { editor: undefined, ai: [] } as never
    expect(problemsOf(testPlugin('grant-none', { permissions: { actions: { 'grant-none.items.read': [] } as never, grants } }))).toEqual([])
  })
})

describe('publish checks and uploaded plugins (architecture review, bug 3)', () => {
  const tables = { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'my-shop-items': { main: {} } } }
  const check = async () => []

  it('accepts publish checks only on the plugin’s own collections', () => {
    const collections = [{ slug: 'my-shop-items' } as never]
    expect(() => validatePlugin(testPlugin('my-shop', { collections, db: tables, publishChecks: { 'my-shop-items': check } }))).not.toThrow()
    expect(() => validatePlugin(testPlugin('my-shop', { collections, db: tables, publishChecks: { posts: check } })))
      .toThrow(/publish check on "posts" must be on one of the plugin's own collections/)
  })

  it('refuses every part an uploaded plugin may not have, not only the ones listed once', () => {
    const uploaded = (extra: Partial<ShadePlugin>): ShadePlugin => ({ name: 'uploaded-probe', version: '1.0.0', description: 'Test', ...extra })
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
    ] as Partial<ShadePlugin>[]) {
      expect(() => setUntrustedPlugins([uploaded(extra)]), Object.keys(extra)[0]).toThrow(/may not have|needs the \w+ capability, which needs a trusted plugin/)
    }
    expect(() => setUntrustedPlugins([uploaded({ capabilities: { email: {}, subscribe: {} }, on: { 'entries.entry.published': async () => {} } })])).not.toThrow()
    // Its capabilities too (decision 0011): one only trusted plugins may have is refused, whatever the sandbox package said.
    expect(() => setUntrustedPlugins([uploaded({ capabilities: { webhooks: {} } })])).toThrow(/requires the webhooks capability, which needs a trusted plugin/)
    // Schedules run in the sandbox (decision 0011 point 20), by interval or by cron, with the capability, at most 5.
    const nightly = (name: string) => ({ name, cron: '0 3 * * *', timeZone: 'Europe/Amsterdam', run: async () => {} })
    expect(() => setUntrustedPlugins([uploaded({ capabilities: { schedule: {} }, schedules: [nightly('nightly')] })])).not.toThrow()
    expect(() => setUntrustedPlugins([uploaded({ capabilities: { schedule: {} }, schedules: ['a', 'b', 'c', 'd', 'e', 'f'].map(nightly) })])).toThrow(/at most 5 schedules: it has 6/)
    setUntrustedPlugins([])
  })
})

describe('the SHADE versions a plugin works with (decision 0011)', () => {
  it('rejects a range it cannot read', () => {
    expect(() => validatePlugin(testPlugin('bad-range', { shade: 'latest' }))).toThrow(/shade "latest" must be a version range/)
  })

  it('refuses a plugin made for another version of SHADE, and loads one made for this one', async () => {
    await expect(loadPlugins([testPlugin('too-new', { shade: '^99.0.0' })], { db: unusedDb, migrate: false, pluginsDir }))
      .rejects.toThrow(/"too-new" works with SHADE \^99\.0\.0, this is SHADE \d+\.\d+\.\d+/)
    await expect(loadPlugins([testPlugin('fits', { shade: '*' })], { db: unusedDb, migrate: false, pluginsDir })).resolves.toBeDefined()
  })
})

describe('loadPlugins', () => {
  it('rejects duplicate plugin names', async () => {
    await expect(loadPlugins([testPlugin('twice'), testPlugin('twice')], { db: unusedDb, migrate: false, pluginsDir }))
      .rejects.toThrow(/is given twice/)
  })

  it('refuses a server package whose manifest sets sandbox: it runs in the API\'s process, so it may not show as untrusted', async () => {
    // What a server package's plugin.mjs exports, as the start hands it over: `sandbox` is SHADE's to set, for sandbox
    // packages only. Judged by it, this one would pass as untrusted and show as one on the Plugins screen.
    const sandbox = { author: null, capabilities: [], hosts: [], installedAt: '2026-11-26T10:00:00.000Z' }
    const claiming: ShadePlugin = { name: 'claims-sandbox', version: '1.0.0', description: 'Test plugin', shade: '*', sandbox }
    await expect(loadPlugins([claiming], { db: unusedDb, migrate: false, pluginsDir }))
      .rejects.toThrow('"sandbox" is not allowed: SHADE sets it for sandbox packages only, never the plugin')
    // Only the code that builds a sandbox package's plugin sets it, and says so: the plugin is then untrusted.
    expect(() => validatePlugin(claiming, 'untrusted')).not.toThrow()
  })

  it('registers actions and grants (can() sees them afterwards)', async () => {
    await loadPlugins([testPlugin('grants-test')], { db: unusedDb, migrate: false, pluginsDir })
    expect(can({ role: 'editor' }, 'grants-test.items.read' as never)).toBe(true)
    expect(can({ role: 'editor' }, 'grants-test.items.manage' as never)).toBe(false)
    expect(can({ role: 'admin' }, 'grants-test.items.manage' as never)).toBe(true)
  })

  it('exposes only safe-for-ai plugin tools next to MCP_TOOLS', async () => {
    const loaded = await loadPlugins([testPlugin('tools-test', {
      mcp: { tools: [tool('tools_test_list', 'tools-test.items.read'), { ...tool('tools_test_all', 'tools-test.items.read'), exposure: 'admin-only' }] }
    })], { db: unusedDb, migrate: false, pluginsDir })
    expect(loaded.routes).toBeDefined()
    expect(activeMcpTools().map(spec => spec.name)).toEqual([...MCP_TOOLS.map(spec => spec.name), 'tools_test_list'])
    // Switched off, its tools are gone; a new load starts the plugin tools afresh.
    setPluginSwitch(['tools-test'], [])
    expect(activeMcpTools()).toHaveLength(MCP_TOOLS.length)
    setPluginSwitch([], [])
    await loadPlugins([], { db: unusedDb, migrate: false, pluginsDir })
    expect(activeMcpTools()).toHaveLength(MCP_TOOLS.length)
  })

  it('refuses a part no kernel code or feature slot owns, instead of ignoring it (decision 0003)', () => {
    expect(() => validatePlugin({ ...testPlugin('unknown-part'), widgets: [] } as never)).toThrow(/"widgets" is not a part SHADE knows/)
  })

  it('prefixes job names with the plugin name', async () => {
    const loaded = await loadPlugins([testPlugin('jobs-test', { schedules: [{ name: 'tidy', intervalMs: 1000, run: async () => {} }] })], { db: unusedDb, migrate: false, pluginsDir })
    expect(loaded.schedules.map(schedule => schedule.name)).toEqual(['jobs-test.tidy'])
  })

  it('loads a cron schedule with its time zone, and refuses one it cannot read when the plugin loads (decision 0013 point 13)', async () => {
    const run = async () => {}
    const loaded = await loadPlugins([testPlugin('cron-test', { schedules: [
      { name: 'nightly', cron: '0 3 * * *', timeZone: 'Europe/Amsterdam', run },
      { name: 'weekdays', cron: '30 8 * * mon-fri', run }
    ] })], { db: unusedDb, migrate: false, pluginsDir })
    expect(loaded.schedules).toMatchObject([
      { name: 'cron-test.nightly', plugin: 'cron-test', cron: '0 3 * * *', timeZone: 'Europe/Amsterdam' },
      { name: 'cron-test.weekdays', plugin: 'cron-test', cron: '30 8 * * mon-fri' }
    ])
    const refused = (schedule: Record<string, unknown>) => () => validatePlugin(testPlugin('cron-test', { schedules: [{ name: 'tidy', run, ...schedule } as never] }))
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
    const loaded = await loadPlugins([testPlugin('process-test', { processes, capabilities })], { db: unusedDb, migrate: false, pluginsDir })
    expect(loaded.plugins[0]?.processes?.map(process => process.name)).toEqual(['presence', 'sync'])
    const refused = (extra: Partial<ShadePlugin>) => () => validatePlugin(testPlugin('process-test', extra))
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
    await loadPlugins([], { db: unusedDb, migrate: false, pluginsDir })
  })

  it('loads a plugin\'s own health check, trusted or untrusted, and refuses one that is not a function (decision 0013 point 19)', () => {
    const health = async () => ({ ok: true })
    expect(() => validatePlugin(testPlugin('health-test', { health }))).not.toThrow()
    expect(() => validatePlugin(testPlugin('health-test', { health, permissions: undefined }), 'untrusted')).not.toThrow()
    expect(() => validatePlugin(testPlugin('health-test', { health: { ok: true } as never }))).toThrow('health must be a function (ctx, signal) => Promise<{ ok, note? }>')
  })

  it('refuses a process with less than 64 MB, and gives one without memoryMb 64', () => {
    const run = async () => {}
    const plugin = (memoryMb?: number) => testPlugin('memory-test', {
      processes: [{ name: 'presence', run }],
      capabilities: { process: { processes: { presence: { mode: 'singleton', ...(memoryMb === undefined ? {} : { memoryMb }) } } } }
    })
    // 63 is refused, in one sentence naming the minimum and why; 64 is the least it takes.
    expect(() => validatePlugin(plugin(63))).toThrow('capabilities.process.processes.presence.memoryMb: memoryMb must be at least 64 MB: a process\'s thread needs about 30 MB for SHADE\'s own code before the plugin\'s')
    expect(() => validatePlugin(plugin(64))).not.toThrow()
    // Left out, it is 64: what the worker gives the thread, and what the consent shows.
    expect(() => validatePlugin(plugin())).not.toThrow()
    expect(withProcessDefaults({ mode: 'singleton' }).memoryMb).toBe(64)
    expect(capabilityWords('process', resolveCapabilities(plugin()).process!.params)).toEqual(['presence: singleton, 64 MB, at most 10 restarts'])
  })

  it('refuses processes in an untrusted plugin, as a part and as a capability (decision 0013 point 12)', () => {
    const run = async () => {}
    const uploaded = (extra: Partial<ShadePlugin>): ShadePlugin => ({ name: 'uploaded-probe', version: '1.0.0', description: 'Test', ...extra })
    const processes = [{ name: 'presence', run }]
    const process = { processes: { presence: { mode: 'singleton' as const } } }
    // Not a part an untrusted plugin may have, whatever it declares.
    expect(() => setUntrustedPlugins([uploaded({ processes })])).toThrow('processes needs the process capability, which needs a trusted plugin')
    expect(() => setUntrustedPlugins([uploaded({ processes, capabilities: { process } })])).toThrow('processes needs the process capability, which needs a trusted plugin')
    // The capability: refused when required, whatever the sandbox package said.
    expect(() => setUntrustedPlugins([uploaded({ capabilities: { process } })])).toThrow(/requires the process capability, which needs a trusted plugin/)
    // And the loader's own check, for a plugin it is told is untrusted.
    expect(() => validatePlugin(uploaded({ processes, capabilities: { process } }), 'untrusted')).toThrow(/processes are for trusted plugins only/)
    setUntrustedPlugins([])
  })

  it('is all-or-nothing: a failing plugin leaves nothing registered', async () => {
    const good = testPlugin('all-or-nothing', { retention: [{ ...retentionKind, key: 'items' }] })
    const bad = testPlugin('media')
    await expect(loadPlugins([good, bad], { db: unusedDb, migrate: false, pluginsDir })).rejects.toThrow(/reserved/)
    expect(listActions()).not.toContain('all-or-nothing.items.read')
    expect(retentionTargets().map(target => target.key)).not.toContain('all-or-nothing.items')
  })

  it('refuses what a plugin declares twice, before anything registers (second architecture review)', () => {
    const twice = (extra: Partial<ShadePlugin>) => () => validatePlugin(testPlugin('twice', extra))
    expect(twice({ retention: [retentionKind, retentionKind] })).toThrow(/retention kind "items" is declared twice/)
    expect(twice({ schedules: [{ name: 'tidy', intervalMs: 1000, run: async () => {} }, { name: 'tidy', intervalMs: 5000, run: async () => {} }] })).toThrow(/schedule "tidy" is declared twice/)
    expect(twice({ db: { tables: {}, collectionTables: { pages: {} } } as never })).toThrow(/collection table "pages" must start with "twice-"/)
  })

  it('keeps the plugins loaded before when registering fails halfway', async () => {
    const before = testPlugin('before')
    await loadPlugins([before], { db: unusedDb, migrate: false, pluginsDir })
    // Taken outside any plugin, so validation cannot see it: the retention registry throws while registering.
    registerRetention({ ...retentionKind, key: 'broken.items' })
    try {
      const broken = testPlugin('broken', { retention: [retentionKind] })
      await expect(loadPlugins([before, broken], { db: unusedDb, migrate: false, pluginsDir })).rejects.toThrow(/already registered/)
      expect(can({ role: 'editor' }, 'before.items.read' as never)).toBe(true)
      expect(listActions()).not.toContain('broken.items.read')
    } finally {
      unregisterRetention('broken.items')
    }
  })

  it('refuses account routes in an uploaded plugin: they keep public and session routes (decision 0009)', async () => {
    const loaded = await loadPlugins([], { db: unusedDb, migrate: false, pluginsDir })
    const route = { method: 'GET' as const, path: '/mine', auth: 'account' as const, handler: async () => null }
    const upload = { name: 'upload-visitor', version: '1.0.0', description: 'x', sandbox: true, server: { routes: [route] } }
    expect(() => setUntrustedPlugins([upload as never])).toThrow('server: account and token routes need a trusted plugin: GET /mine (account)')
    expect(matchPluginRoute(loaded.routes, 'GET', 'upload-visitor', '/mine')).toBeNull()
  })

  it('refuses to migrate a plugin without generated migrations', async () => {
    const table = pgTable('no_migrations_items', { id: serial('id').primaryKey() })
    await expect(loadPlugins([testPlugin('no-migrations', { db: { tables: { table }, migrationsFolder: 'migrations' } })], { db: unusedDb, owner: unusedDb, migrate: true, pluginsDir }))
      .rejects.toThrow(/no migrations/)
  })

  it('runs plugin migrations with a per-plugin migrations table only when migrate is true', async () => {
    const test = await createTestDatabase()
    try {
      const items = pgTable('loader_test_items', { id: serial('id').primaryKey(), name: text('name').notNull() })
      const exists = async () => (await test.owner.execute<{ found: string | null }>(sql`select to_regclass('loader_test_items') as found`))[0]?.found
      await loadPlugins([testPlugin('loader-test', { db: { tables: { items }, migrationsFolder: 'migrations' } })], { db: test.db, migrate: false, pluginsDir })
      expect(await exists()).toBeNull()
      resetPermissions()
      await loadPlugins([testPlugin('loader-test', { db: { tables: { items }, migrationsFolder: 'migrations' } })], { db: test.db, owner: test.owner, migrate: true, pluginsDir })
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
      const plugin = () => testPlugin('loader-test', { db: { tables: { items }, migrationsFolder: 'migrations' } })
      const exists = async () => (await test.owner.execute<{ found: string | null }>(sql`select to_regclass('loader_test_items') as found`))[0]?.found
      const failing = { before: vi.fn(async () => {
        throw new Error('the backup failed')
      }) }
      await expect(loadPlugins([plugin()], { db: test.db, owner: test.owner, migrate: true, pluginsDir, backup: failing })).rejects.toThrow('the backup failed')
      expect(failing.before).toHaveBeenCalledWith({ core: [], plugins: { 'loader-test': [expect.stringMatching(/^0000_/)] } })
      expect(await exists()).toBeNull()

      resetPermissions()
      const backup = { before: vi.fn(async () => {
        // Asked before anything runs.
        expect(await exists()).toBeNull()
      }) }
      const loaded = await loadPlugins([plugin()], { db: test.db, owner: test.owner, migrate: true, pluginsDir, backup })
      expect(backup.before).toHaveBeenCalledOnce()
      expect(loaded.migrated).toEqual({ 'loader-test': [expect.stringMatching(/^0000_/)] })
      expect(await exists()).toBe('loader_test_items')

      // Nothing pending: no backup asked, nothing migrated.
      resetPermissions()
      const idle = { before: vi.fn(async () => {}) }
      expect((await loadPlugins([plugin()], { db: test.db, owner: test.owner, migrate: true, pluginsDir, backup: idle })).migrated).toEqual({})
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
      await loadPlugins([testPlugin('loader-test', { db: { tables: { items }, migrationsFolder: 'migrations' } })], {
        db: test.db,
        owner: test.owner,
        migrate: true,
        pluginsDir: fileURLToPath(new URL('../../../kernel/plugins/nowhere', import.meta.url)),
        pluginDirs: { 'loader-test': `${pluginsDir}/loader-test` }
      })
      expect((await test.owner.execute<{ found: string | null }>(sql`select to_regclass('loader_test_items') as found`))[0]?.found).toBe('loader_test_items')
    } finally {
      await test.drop()
    }
  }, 30_000)
})

describe('matchPluginRoute', () => {
  const routesOf = async (name: string) => (await loadPlugins([testPlugin(name)], { db: unusedDb, migrate: false, pluginsDir })).routes

  it('matches method and exact path', async () => {
    const routes = await routesOf('match-a')
    expect(matchPluginRoute(routes, 'GET', 'match-a', '/items')?.route.path).toBe('/items')
    expect(matchPluginRoute(routes, 'post', 'match-a', '/items')?.route.auth).toBe('public')
  })

  it('captures :param segments', async () => {
    const routes = await routesOf('match-b')
    expect(matchPluginRoute(routes, 'GET', 'match-b', '/items/a%20b')?.params).toEqual({ id: 'a b' })
    expect(matchPluginRoute(routes, 'GET', 'match-b', '/items/v1.2')?.params).toEqual({ id: 'v1.2' })
  })

  it('refuses params that are folder steps or malformed: a worker would get another path', async () => {
    const routes = await routesOf('match-d')
    for (const id of ['..', '.', '%2E%2E', '%2e', '.%2E', '%']) expect(matchPluginRoute(routes, 'GET', 'match-d', `/items/${id}`), id).toBeNull()
  })

  it('returns null for unknown plugin, path or method', async () => {
    const routes = await routesOf('match-c')
    expect(matchPluginRoute(routes, 'GET', 'other', '/items')).toBeNull()
    expect(matchPluginRoute(routes, 'GET', 'match-c', '/nope')).toBeNull()
    expect(matchPluginRoute(routes, 'DELETE', 'match-c', '/items')).toBeNull()
    expect(matchPluginRoute(routes, 'GET', 'match-c', '/items/1/extra')).toBeNull()
  })
})

describe('consent categories', () => {
  const maps = { key: 'embed', label: 'consent.maps.label', description: 'consent.maps.description', purpose: 'consent.maps.purpose' }

  it('refuses categories whose texts are not keys, or with the same key twice', () => {
    expect(() => validatePlugin(testPlugin('consent-bad', { consent: { categories: [{ ...maps, label: { nl: 'Kaarten' } as never }] } }))).toThrow(/consent category "embed": label/)
    expect(() => validatePlugin(testPlugin('consent-twice', { consent: { categories: [maps, maps] } }))).toThrow(/declared twice/)
  })

  it('gives the site the categories of plugins that are on, in the page language', async () => {
    await loadPlugins([testPlugin('consent-maps', { consent: { categories: [maps] } })], { db: unusedDb, migrate: false, pluginsDir })
    setPluginMessages('consent-maps', {
      en: { 'consent.maps.label': 'Maps', 'consent.maps.description': 'Load maps from Google.', 'consent.maps.purpose': 'Show the map on the page.' },
      nl: { 'consent.maps.label': 'Kaarten', 'consent.maps.description': 'Kaarten van Google laden.', 'consent.maps.purpose': 'De kaart op de pagina tonen.' }
    })
    expect(publicConsentCategories(await activeConsentCategories({} as never), 'nl', 'nl')).toEqual([{ key: 'consent-maps.embed', label: 'Kaarten', description: 'Kaarten van Google laden.', purpose: 'De kaart op de pagina tonen.', hosts: [], cookies: [], privacyUrl: null, needsProof: false, head: false, version: expect.stringMatching(/^[0-9a-f]{16}$/) }])
    expect(publicConsentCategories(await activeConsentCategories({} as never), 'en', 'nl')[0]?.label).toBe('Maps')
    setPluginSwitch(['consent-maps'], [])
    try {
      expect(await activeConsentCategories({} as never)).toEqual([])
    } finally {
      setPluginSwitch([], [])
    }
  })
})

describe('content security sources', () => {
  it('refuses sources that are not https host names', () => {
    for (const source of ['http://maps.example.com', 'https://maps.example.com/embed', '*', `'unsafe-inline'`, 'https://*']) {
      expect(() => validatePlugin(testPlugin('csp-bad', { allowedSources: { site: { frame: [source] } } }))).toThrow(/https:\/\/ host names/)
    }
    expect(() => validatePlugin(testPlugin('csp-good', { allowedSources: { site: { frame: ['https://*.maps.example.com'] }, admin: { img: ['https://tiles.example.com:8443'] } }, consent: { exempt: { reason: 'A test of the sources only.' } } }))).not.toThrow()
  })

  it('adds the sources of plugins that are on to the site, and of every plugin to the admin', async () => {
    await loadPlugins([
      testPlugin('csp-maps', { allowedSources: { site: { frame: ['https://maps.example.com'], img: ['https://tiles.example.com'] }, admin: { img: ['https://tiles.example.com'] } }, consent: { exempt: { reason: 'A test of the sources only.' } } }),
      testPlugin('csp-video', { allowedSources: { site: { frame: ['https://video.example.com', 'https://maps.example.com'] } }, consent: { exempt: { reason: 'A test of the sources only.' } } })
    ], { db: unusedDb, migrate: false, pluginsDir })
    expect(pluginContentSources('site')).toEqual({ img: ['https://tiles.example.com'], frame: ['https://maps.example.com', 'https://video.example.com'] })
    setPluginSwitch(['csp-maps', 'csp-video'], ['csp-video'])
    try {
      expect(pluginContentSources('site')).toEqual({ frame: ['https://video.example.com', 'https://maps.example.com'] })
      expect(pluginContentSources('admin')).toEqual({ img: ['https://tiles.example.com'] })
    } finally {
      setPluginSwitch([], [])
    }
  })
})

describe('one way to register (cleanup step 6)', () => {
  afterEach(async () => {
    await loadPlugins([], { db: unusedDb, migrate: false, pluginsDir })
    clearCollections()
  })

  const kept = { key: 'items', label: 'x', defaultDays: 30, minDays: 7, purge: async () => 0 }

  it('loads the catalog again: what a load registered is forgotten first, not refused as taken', async () => {
    const plugin = testPlugin('again', { retention: [kept] })
    await loadPlugins([plugin], { db: unusedDb, migrate: false, pluginsDir })
    await loadPlugins([plugin], { db: unusedDb, migrate: false, pluginsDir })
    expect(can({ role: 'editor' }, 'again.items.read' as never)).toBe(true)
    expect(retentionTargets().filter(target => target.key === 'again.items')).toHaveLength(1)
  })

  it('writes keys only SHADE uses short, and registers them under the plugin’s name', async () => {
    expect(() => validatePlugin(testPlugin('short', { retention: [{ ...kept, key: 'short.items' }] }))).toThrow(/retention kind "short\.items" must be a short key/)
    expect(() => validatePlugin(testPlugin('short', { schedules: [{ name: 'Tidy Up', intervalMs: 1000, run: async () => {} }] }))).toThrow(/schedule "Tidy Up" must be a short key/)
    expect(() => validatePlugin(testPlugin('short', { retention: [{ ...kept, defaultDays: 1 }] }))).toThrow(/its default is below its minimum/)
    await loadPlugins([testPlugin('short', { retention: [kept] })], { db: unusedDb, migrate: false, pluginsDir })
    expect(retentionTargets().map(target => target.key)).toContain('short.items')
  })

  it('refuses a name another plugin registered', async () => {
    const tool = (name: string) => ({ spec: { name, description: 't', action: 'one.items.read' as never, readOnly: true, input: z.object({}), handler: async () => null }, exposure: 'safe-for-ai' as const })
    const one = testPlugin('one', { mcp: { tools: [tool('one_list')] } })
    await loadPlugins([one], { db: unusedDb, migrate: false, pluginsDir })
    await expect(loadPlugins([one, testPlugin('one-more', {
      permissions: { actions: { 'one-more.items.read': [] } as never, grants: { ai: ['one-more.items.read'] as never[] } },
      mcp: { tools: [{ ...tool('one_list'), spec: { ...tool('one_list').spec, action: 'one-more.items.read' as never } }] }
    })], { db: unusedDb, migrate: false, pluginsDir })).rejects.toThrow(/MCP tool "one_list" must start with "one_more_"/)
  })

  it('registers the content model with the plugins’ collections, and refuses one that does not fit', async () => {
    const collection = { slug: 'shelf-items', labels: { singular: 'Item', plural: 'Items' }, fields: [{ kind: 'text', name: 'title', label: 'Title' }] } as never
    const tables = { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'shelf-items': { main: {} } } }
    await loadPlugins([testPlugin('shelf', { collections: [collection], db: tables })], { db: unusedDb, migrate: false, pluginsDir })
    expect(getCollection('shelf-items')?.labels.plural).toBe('Items')
    expect(can({ role: 'admin' }, 'collections.shelf-items.read' as never)).toBe(true)
    // The plugin owns its collections' actions: they are refused while it is off.
    expect(ownerOf('collections.shelf-items.read')).toEqual({ kind: 'plugin', name: 'shelf' })
    setPluginSwitch(['shelf'], [])
    expect(decide({ role: 'admin' }, 'collections.shelf-items.read')).toEqual({ allowed: false, reason: 'switched-off' })
    setPluginSwitch([], [])
    // Loaded again without it: nothing of it is owned any more.
    await loadPlugins([], { db: unusedDb, migrate: false, pluginsDir })
    expect(ownerOf('collections.shelf-items.read')).toBeUndefined()
    await loadPlugins([testPlugin('shelf', { collections: [collection], db: tables })], { db: unusedDb, migrate: false, pluginsDir })

    const broken = { slug: 'shelf-items', labels: { singular: 'Item', plural: 'Items' }, fields: [{ kind: 'relation', name: 'owner', label: 'Owner', to: 'nowhere' }] } as never
    await expect(loadPlugins([testPlugin('shelf', { collections: [broken], db: tables })], { db: unusedDb, migrate: false, pluginsDir }))
      .rejects.toThrow(/The plugins do not fit together/)
  })
})

describe('a plugin acting as itself, with what it declares in uses (decision 0011)', () => {
  afterEach(async () => {
    await loadPlugins([], { db: unusedDb, migrate: false, pluginsDir })
    clearCollections()
  })

  it('gives the plugin’s actor exactly its uses: nothing by default, nothing another plugin declared', async () => {
    await loadPlugins([
      testPlugin('reader', { uses: ['content.read', 'media.read', 'reader.items.manage'] as never[] }),
      testPlugin('quiet')
    ], { db: unusedDb, migrate: false, pluginsDir })
    const reader = pluginActor('reader')
    expect(reader).toEqual({ id: '00000000-0000-0000-0000-000000000000', role: 'plugin', name: 'plugin:reader', plugin: 'reader' })
    expect(can(reader, 'content.read')).toBe(true)
    expect(can(reader, 'media.read')).toBe(true)
    expect(can(reader, 'reader.items.manage' as never)).toBe(true)
    // Not declared: refused, though an editor may.
    expect(can(reader, 'media.update')).toBe(false)
    expect(can(reader, 'reader.items.read' as never)).toBe(false)
    expect(can({ role: 'editor' }, 'media.update')).toBe(true)
    // Another plugin's actor holds nothing of it, and a plugin actor without a plugin's name nothing at all.
    expect(can(pluginActor('quiet'), 'media.read')).toBe(false)
    expect(can({ role: 'plugin' }, 'media.read')).toBe(false)
    expect([...pluginGrantsOf('reader')].sort()).toEqual(['content.read', 'media.read', 'reader.items.manage'])
  })

  it('forgets the grants when the catalog loads again without them', async () => {
    await loadPlugins([testPlugin('fickle', { uses: ['media.read'] as never[] })], { db: unusedDb, migrate: false, pluginsDir })
    expect(can(pluginActor('fickle'), 'media.read')).toBe(true)
    await loadPlugins([testPlugin('fickle')], { db: unusedDb, migrate: false, pluginsDir })
    expect(can(pluginActor('fickle'), 'media.read')).toBe(false)
  })

  it('can never grant what stays with admins: accounts, roles, tokens, settings, plugins, the logs, private collections, the rest of MCP’s forbidden list', () => {
    const named = ['team.manage', 'team.read', 'tokens.manage', 'settings.update', 'settings.read', 'plugins.manage', 'plugins.read', 'errors.manage', 'errors.read', 'audit.read', 'private.read', 'programs.read', 'programs.manage']
    // A collection of personal data carries the class `never-plugin`.
    const privateNotes = ['read', 'create', 'update', 'publish', 'delete'].map(verb => privateAction(verb))
    // Everything MCP never reaches either, but uploading media and asking for a rebuild of the
    // site (a website plugin's own changes, decision 0012).
    const mcpForbidden = listCoreActions().filter(action => isMcpForbidden(action))
    const mcp = mcpForbidden.filter(action => !['media.upload', 'rebuild.request'].includes(action))
    expect(mcpForbidden.length - mcp.length).toBe(2)
    for (const action of [...named, ...mcp]) {
      expect(mayHold('plugin', action), action).toBe(false)
      expect(() => validatePlugin(testPlugin('greedy', { uses: [action] as never[] })), action).toThrow(`"${action}" can never be granted to a plugin`)
    }
    // The private collection's class (`never-plugin`) is known once it is registered: the load refuses it then
    // (`setPluginGrants`), and the plugins loaded before come back.
    registerCollectionActions([privateCollection])
    for (const action of privateNotes) {
      expect(mayHold('plugin', action), action).toBe(false)
      expect(() => setPluginGrants('greedy', [action]), action).toThrow(`"${action}" can never be granted to a plugin`)
    }
    // An action SHADE doesn't have, in core's namespaces, is no plugin's either.
    expect(() => validatePlugin(testPlugin('greedy', { uses: ['roles.create'] as never[] }))).toThrow('"roles.create" in uses is not a core action')
    // And `can` refuses them, whatever was set.
    expect(can(pluginActor('greedy'), 'team.manage')).toBe(false)
    // What a plugin may be granted of core's own actions, for the record.
    expect(listCoreActions().filter(action => mayHold('plugin', action))).toEqual(['content.read', 'media.read', 'media.upload', 'media.update', 'rebuild.request'])
    // Collections' publish and delete are grantable: the content services are for them.
    for (const action of ['collections.publisher-items.publish', 'collections.publisher-items.delete']) {
      expect(mayHold('plugin', action), action).toBe(true)
      expect(() => validatePlugin(testPlugin('publisher', { uses: [action] as never[] })), action).not.toThrow()
    }
    expect(() => validatePlugin(testPlugin('uploader', { uses: ['media.upload'] as never[] }))).not.toThrow()
  })

  it('refuses another plugin’s actions, undeclared own actions, repeats and what is not a list', () => {
    expect(() => validatePlugin(testPlugin('nosy', { uses: ['other.items.read'] as never[] }))).toThrow('"other.items.read" in uses is not a core action, a collection\'s or one of the plugin\'s own')
    expect(() => validatePlugin(testPlugin('nosy', { uses: ['nosy.secret.read'] as never[] }))).toThrow('"nosy.secret.read" in uses is not one of the plugin\'s own actions')
    expect(() => validatePlugin(testPlugin('nosy', { uses: ['media.read', 'media.read'] as never[] }))).toThrow('use "media.read" is declared twice')
    expect(() => validatePlugin(testPlugin('nosy', { uses: 'media.read' as never }))).toThrow('uses must be a list of actions')
    expect(() => validatePlugin(testPlugin('nosy', { uses: ['collections.nosy-items.burn'] as never[] }))).toThrow('not a core action')
  })

  it('refuses an action SHADE does not know at load, and keeps the plugins loaded before', async () => {
    await loadPlugins([testPlugin('steady', { uses: ['media.read'] as never[] })], { db: unusedDb, migrate: false, pluginsDir })
    await expect(loadPlugins([testPlugin('steady', { uses: ['media.read'] as never[] }), testPlugin('typo', { uses: ['collections.postz.read'] as never[] })], { db: unusedDb, migrate: false, pluginsDir }))
      .rejects.toThrow('Plugin "typo": "collections.postz.read" in uses is not an action SHADE knows')
    expect(can(pluginActor('steady'), 'media.read')).toBe(true)
    expect(can(pluginActor('typo'), 'media.read')).toBe(false)
  })

  it('grants core’s collections and the plugin’s own, never another plugin’s', async () => {
    const collection = (slug: string) => ({ slug, labels: { singular: 'Item', plural: 'Items' }, fields: [{ kind: 'text', name: 'title', label: 'Title' }] }) as never
    const shelf = testPlugin('shelf', { collections: [collection('shelf-items')], db: { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'shelf-items': { main: {} } } } as never, uses: ['collections.shelf-items.read', 'media.read'] as never[] })
    await loadPlugins([shelf], { db: unusedDb, migrate: false, pluginsDir })
    expect(can(pluginActor('shelf'), 'collections.shelf-items.read' as never)).toBe(true)
    await expect(loadPlugins([shelf, testPlugin('snoop', { uses: ['collections.shelf-items.delete'] as never[] })], { db: unusedDb, migrate: false, pluginsDir }))
      .rejects.toThrow('Plugin "snoop": "collections.shelf-items.delete" in uses is a collection of the shelf plugin')
    // The load before stays.
    expect(can(pluginActor('shelf'), 'collections.shelf-items.read' as never)).toBe(true)
    expect(can(pluginActor('snoop'), 'collections.shelf-items.delete' as never)).toBe(false)
  })

  it('refuses default grants to the plugin role: no plugin grants every plugin', () => {
    expect(() => validatePlugin(testPlugin('lavish', { permissions: { actions: { 'lavish.items.read': [] } as never, grants: { plugin: ['lavish.items.read'] } as never } })))
      .toThrow('cannot grant to the plugin role')
  })

  it('leaves uses to plugins with full access: an uploaded plugin may not declare them (platform plan, rule 3)', () => {
    const sandboxed = testPlugin('boxed', { permissions: undefined, uses: ['media.read'] as never[], server: { routes: [] } })
    expect(() => setUntrustedPlugins([sandboxed])).toThrow('an untrusted plugin may not have uses')
  })
})

describe('plugins that build on other plugins, and the collections they share (decision 0012)', () => {
  afterEach(() => {
    clearCollections()
    resetPermissions()
  })

  const collection = (slug: string) => ({ slug, labels: { singular: 'Item', plural: 'Items' }, fields: [{ kind: 'text', name: 'title', label: 'Title' }] }) as never
  /** A plugin with collections of its own, sharing some of them. */
  const provider = (name: string, slugs: string[], shared: string[] = [], version = '1.2.0') => testPlugin(name, {
    version,
    collections: slugs.map(collection),
    db: { tables: {}, migrationsFolder: 'migrations', collectionTables: Object.fromEntries(slugs.map(slug => [slug, { main: {} }])) } as never,
    ...(shared.length ? { shares: { collections: shared } } : {})
  })

  it('refuses requires that is a list, names no plugin, has a range not within one major version or names itself', () => {
    expect(() => validatePlugin(testPlugin('needy', { requires: ['shelf'] as never }))).toThrow(/requires names each plugin with the versions it works with, \{ '<plugin>': '<range>' \} such as \{ 'shelf': '\^1\.0\.0' \}/)
    expect(() => validatePlugin(testPlugin('needy', { requires: { Shelf: '^1.0.0' } }))).toThrow('requires "Shelf": not a plugin name')
    expect(() => validatePlugin(testPlugin('needy', { requires: { shelf: 'latest' } }))).toThrow('Plugin "needy" requires "shelf" "latest": a plugin requires another with a range within one major version of it')
    expect(() => validatePlugin(testPlugin('needy', { requires: { needy: '^1.0.0' } }))).toThrow('a plugin cannot require itself')
    // Within one major version (decision 0012): an exact version, a caret range (for 0.x within the minor) or a tilde range.
    expect(() => validatePlugin(testPlugin('needy', { requires: { 'shelf': '^1.0.0', 'shelf-extra': '~1.2.0', 'shelf-plus': '1.2.0', 'shelf-zero': '^0.2.0' } }))).not.toThrow()
    // Not *, x, an open end or a range across major versions, each refused naming the plugins and the rule.
    for (const range of ['*', 'x', '1.x', '>=1.0.0', '>1.0.0', '>=1.0.0 <3.0.0', '1.x || 2.x', '^1.0.0 || ^2.0.0']) {
      expect(() => validatePlugin(testPlugin('needy', { requires: { shelf: range } })), range)
        .toThrow(`Plugin "needy" requires "shelf" "${range}": a plugin requires another with a range within one major version of it, an exact version (1.2.0), ^1.2.0 or ~1.2.0 (decision 0012)`)
    }
  })

  it('refuses to share what is not its own collection or account role, or anything but collections and account roles', () => {
    expect(() => validatePlugin(provider('shelf', ['shelf-items'], ['posts']))).toThrow('shares.collections: "posts" is not one of the plugin\'s own collections')
    expect(() => validatePlugin(testPlugin('shelf', { shares: { accountRoles: ['staff'] } }))).toThrow('shares.accountRoles: "staff" is not one of the plugin\'s own account roles')
    expect(() => validatePlugin(testPlugin('shelf', { shares: { accountRoles: ['staff'] }, accounts: { roles: { staff: { can: ['items.read'] } } } }))).not.toThrow()
    expect(() => validatePlugin(testPlugin('shelf', { shares: { forms: ['contact'] } as never }))).toThrow('shares.forms: a plugin can share only its collections and its account roles')
    expect(() => validatePlugin(testPlugin('shelf', { shares: { collections: 'shelf-items' } as never }))).toThrow('shares.collections must be a list')
    expect(() => validatePlugin(provider('shelf', ['shelf-items'], ['shelf-items']))).not.toThrow()
  })

  it('refuses a plugin whose required plugin is missing or of another version, naming both, and plugins that require each other', async () => {
    await expect(loadPlugins([testPlugin('needy', { requires: { shelf: '^1.0.0' } })], { db: unusedDb, migrate: false, pluginsDir }))
      .rejects.toThrow('Plugin "needy" requires "shelf" ^1.0.0, which is not installed')
    await expect(loadPlugins([provider('shelf', ['shelf-items'], [], '2.0.0'), testPlugin('needy', { requires: { shelf: '^1.0.0' } })], { db: unusedDb, migrate: false, pluginsDir }))
      .rejects.toThrow('Plugin "needy" requires "shelf" ^1.0.0, but "shelf" is 2.0.0')
    await expect(loadPlugins([testPlugin('hen', { requires: { egg: '^1.0.0' } }), testPlugin('egg', { requires: { hen: '^1.0.0' } })], { db: unusedDb, migrate: false, pluginsDir }))
      .rejects.toThrow('Plugins "hen" → "egg" → "hen" require each other in a cycle')
  })

  it('loads the plugins a plugin requires first, whatever order they are given in', async () => {
    const loaded = await loadPlugins([testPlugin('top', { requires: { middle: '^1.0.0' } }), testPlugin('middle', { requires: { base: '^1.0.0' } }), testPlugin('base'), testPlugin('apart')], { db: unusedDb, migrate: false, pluginsDir })
    expect(loaded.plugins.map(plugin => plugin.name)).toEqual(['base', 'middle', 'top', 'apart'])
  })

  it('counts a plugin as off while a plugin it requires is off', async () => {
    await loadPlugins([testPlugin('base'), testPlugin('top', { requires: { base: '^1.0.0' } })], { db: unusedDb, migrate: false, pluginsDir })
    setPluginSwitch(['base', 'top'], ['top'])
    try {
      expect(isPluginOn('top')).toBe(false)
      expect(can({ role: 'admin' }, 'top.items.read' as never)).toBe(false)
      setPluginSwitch(['base', 'top'], ['base', 'top'])
      expect(isPluginOn('top')).toBe(true)
      expect(can({ role: 'admin' }, 'top.items.read' as never)).toBe(true)
    } finally {
      setPluginSwitch([], [])
    }
  })

  it('grants a required plugin’s shared collections, never one it does not share, nor any of a plugin not required', async () => {
    const shelf = provider('shelf', ['shelf-items', 'shelf-notes'], ['shelf-items'])
    const reader = testPlugin('reader', { requires: { shelf: '^1.0.0' }, uses: ['collections.shelf-items.read', 'collections.shelf-items.create'] as never[] })
    await loadPlugins([reader, shelf], { db: unusedDb, migrate: false, pluginsDir })
    expect(can(pluginActor('reader'), 'collections.shelf-items.read' as never)).toBe(true)
    expect(can(pluginActor('reader'), 'collections.shelf-items.create' as never)).toBe(true)
    expect(can(pluginActor('reader'), 'collections.shelf-items.delete' as never)).toBe(false)
    expect(can(pluginActor('reader'), 'collections.shelf-notes.read' as never)).toBe(false)

    const notes = testPlugin('reader', { requires: { shelf: '^1.0.0' }, uses: ['collections.shelf-notes.read'] as never[] })
    await expect(loadPlugins([shelf, notes], { db: unusedDb, migrate: false, pluginsDir }))
      .rejects.toThrow('Plugin "reader": "collections.shelf-notes.read" in uses is a collection of the shelf plugin, which shelf does not share (shares.collections)')
    const stranger = testPlugin('stranger', { uses: ['collections.shelf-items.read'] as never[] })
    await expect(loadPlugins([shelf, stranger], { db: unusedDb, migrate: false, pluginsDir }))
      .rejects.toThrow('Plugin "stranger": "collections.shelf-items.read" in uses is a collection of the shelf plugin, which it does not require')
  })

  it('leaves out, for the API’s start, a plugin whose requirements are not met, and the plugins that build on it', () => {
    const met = withRequirementsMet([
      testPlugin('base', { version: '2.0.0' }),
      testPlugin('middle', { requires: { base: '^1.0.0' } }),
      testPlugin('top', { requires: { middle: '^1.0.0' } }),
      testPlugin('apart')
    ])
    expect(met.plugins.map(plugin => plugin.name)).toEqual(['base', 'apart'])
    expect(met.leftOut.map(({ plugin, problem }) => [plugin.name, problem])).toEqual([
      ['middle', 'Plugin "middle" requires "base" ^1.0.0, but "base" is 2.0.0'],
      ['top', 'Plugin "top" requires "middle" ^1.0.0, which was left out']
    ])
  })

  it('leaves out, for the API’s start, a plugin granted a collection its required plugin no longer shares, or of a plugin it does not require, instead of refusing every plugin', async () => {
    // shelf 1.3.0 stopped sharing shelf-items; reader, installed against 1.2.0, still uses it; above reader, another.
    const shelf = provider('shelf', ['shelf-items'], [], '1.3.0')
    const reader = testPlugin('reader', { requires: { shelf: '^1.0.0' }, uses: ['collections.shelf-items.read'] as never[] })
    const top = testPlugin('top', { requires: { reader: '^1.0.0' } })
    const stranger = testPlugin('stranger', { uses: ['collections.shelf-items.read'] as never[] })
    const met = withRequirementsMet([shelf, reader, top, stranger, testPlugin('apart')])
    expect(met.plugins.map(plugin => plugin.name)).toEqual(['shelf', 'apart'])
    expect(met.leftOut.map(({ plugin, problem }) => [plugin.name, problem])).toEqual([
      ['reader', 'Plugin "reader": "collections.shelf-items.read" in uses is a collection of the shelf plugin, which shelf does not share (shares.collections)'],
      ['stranger', `Plugin "stranger": "collections.shelf-items.read" in uses is a collection of the shelf plugin, which it does not require; a plugin may only be granted core's collections, its own and those shared by a plugin it requires`],
      ['top', 'Plugin "top" requires "reader" ^1.0.0, which was left out']
    ])
    // What is kept loads.
    await expect(loadPlugins(met.plugins, { db: unusedDb, migrate: false, pluginsDir })).resolves.toBeTruthy()
  })

  it('leaves out, for the API’s start, a plugin granted a collection its required plugin no longer has at all', async () => {
    // shelf 1.4.0 dropped shelf-items; reader still uses it. Its grants name an action no plugin has, which would stop
    // the API at start (setPluginGrants), so reader is left out instead.
    const shelf = provider('shelf', [], [], '1.4.0')
    const reader = testPlugin('reader', { requires: { shelf: '^1.0.0' }, uses: ['collections.shelf-items.read'] as never[] })
    const met = withRequirementsMet([shelf, reader])
    expect(met.plugins.map(plugin => plugin.name)).toEqual(['shelf'])
    expect(met.leftOut.map(({ plugin, problem }) => [plugin.name, problem])).toEqual([
      ['reader', 'Plugin "reader": "collections.shelf-items.read" in uses is a collection of the shelf plugin, which shelf no longer has']
    ])
    await expect(loadPlugins(met.plugins, { db: unusedDb, migrate: false, pluginsDir })).resolves.toBeTruthy()
    // The longest required name owns the slug: shelf-extra-items is shelf-extra's, not shelf's.
    const both = testPlugin('reader', { requires: { 'shelf': '^1.0.0', 'shelf-extra': '^1.0.0' }, uses: ['collections.shelf-extra-items.read'] as never[] })
    expect(sharedUseProblems([shelf, provider('shelf-extra', [], [], '1.0.0'), both]).map(entry => entry.problem)).toEqual([
      'Plugin "reader": "collections.shelf-extra-items.read" in uses is a collection of the shelf-extra plugin, which shelf-extra no longer has'
    ])
  })

  it('reads requires by its own entries only: a plugin named constructor is required by no one unless named', () => {
    const plugins = [testPlugin('constructor'), testPlugin('reader'), testPlugin('top', { requires: { reader: '^1.0.0' } })]
    expect(pluginsRequiring(plugins, 'constructor')).toEqual([])
    expect(pluginsRequiring(plugins, 'reader')).toEqual(['top'])
    expect(requiresPlugin(plugins[1]!, 'constructor')).toBe(false)
    // Its shared collections are granted only to plugins that require it.
    const owner = provider('constructor', ['constructor-items'], ['constructor-items'])
    const account = testPlugin('reader', { uses: ['collections.constructor-items.read'] as never[] })
    expect(sharedUseProblems([owner, account]).map(entry => entry.plugin)).toEqual(['reader'])
  })

  it('leaves requires and shares to plugins with full access: an uploaded plugin may not declare them', () => {
    expect(() => setUntrustedPlugins([testPlugin('boxed', { permissions: undefined, requires: { base: '^1.0.0' }, server: { routes: [] } })])).toThrow('an untrusted plugin may not have requires')
    expect(() => setUntrustedPlugins([testPlugin('boxed', { permissions: undefined, shares: { collections: [] }, server: { routes: [] } })])).toThrow('an untrusted plugin may not have shares')
  })
})

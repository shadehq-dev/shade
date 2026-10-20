import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { pgTable, serial, text } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineBlock } from '../../blocks/define'
import { getBlock, registerBlock, unregisterBlock } from '../../blocks/registry'
import { MCP_FORBIDDEN_ACTIONS, MCP_TOOLS } from '../../features/ai/server/mcp/tools'
import { createTestDatabase, TEST_DATABASE_URL } from '../db/testing'
import { createHookRunner } from '../hooks'
import { pluginOfContext, type ServiceContext } from '../context'
import { can, isForbiddenToPlugins, listActions, PLUGIN_GRANTABLE_MCP_FORBIDDEN, pluginGrantsOf, resetPermissions } from '../permissions'
import { CORE_ACTIONS } from '../actions'
import { pluginActor } from '../actor'
import type { ShadePlugin } from './define'
// Through the entry that loads every feature's slot first, as the API does.
import { activeMcpTools, loadPlugins, matchPluginRoute, pluginContentSources, setUploadedPlugins, startPluginJobs, validatePlugin } from '../../exports/plugins'
import { isPluginOn, setPluginSwitch } from './switch'
import { pluginsRequiring, requiresPlugin, sharedUseProblems, withRequirementsMet } from './requires'
import { registerRetention, retentionTargets, unregisterRetention } from '../../features/retention/server/retention'
import { clearCollections, getCollection } from '../../features/entries/shared'
import { publicConsentCategories } from '../../features/consent/server/consent'
import { visitorReference } from '../../plugin-sdk/server'

const pluginsDir = fileURLToPath(new URL('./fixtures', import.meta.url))
const unusedDb = {} as never

/** A small valid plugin; tests break one rule at a time. Names are unique per test (registries are global). */
function testPlugin(name: string, extra: Partial<ShadePlugin> = {}): ShadePlugin {
  return {
    name,
    version: '1.0.0',
    description: 'Test plugin',
    permissions: {
      actions: [`${name}.items.read`, `${name}.items.manage`] as never[],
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

const block = (type: string) => defineBlock({
  type,
  label: 'Test block',
  category: 'content',
  props: z.object({}),
  defaultProps: {},
  fields: []
} as never)

afterEach(() => resetPermissions())

describe('validatePlugin', () => {
  it('rejects a name that is not kebab-case or collides with a core namespace (pages, media, …)', () => {
    expect(() => validatePlugin(testPlugin('Bad_Name'))).toThrow(/kebab-case/)
    expect(() => validatePlugin(testPlugin('media'))).toThrow(/reserved/)
    expect(() => validatePlugin(testPlugin('collections'))).toThrow(/reserved/)
    // Core's parts and built-in collections too (architecture review, bug 4).
    for (const name of ['visitors', 'scheduling', 'consent', 'privacy', 'retention', 'data', 'ai', 'navigation', 'footer', 'posts']) {
      expect(() => validatePlugin(testPlugin(name)), name).toThrow(/reserved/)
    }
    // The areas for managing plugins under /api/plugins, next to the plugins' own routes (cleanup step 7b).
    for (const name of ['catalog', 'packages', 'uploads']) expect(() => validatePlugin(testPlugin(name)), name).toThrow(/reserved/)
  })

  it('rejects tables not prefixed with <snake_name>_', () => {
    const table = pgTable('items', { id: serial('id').primaryKey() })
    expect(() => validatePlugin(testPlugin('my-shop', { db: { tables: { table }, migrationsFolder: 'migrations' } })))
      .toThrow(/table "items" must start with "my_shop_"/)
  })

  it('rejects block types not prefixed with <name>.', () => {
    expect(() => validatePlugin(testPlugin('my-shop', { blocks: { definitions: [block('hero-2')] } }))).toThrow(/block type "hero-2"/)
  })

  it('rejects admin pages outside /plugins/<name>/', () => {
    expect(() => validatePlugin(testPlugin('my-shop', { admin: { pages: [{ path: '/orders', file: 'src/admin/Orders.vue' }] } })))
      .toThrow(/admin page "\/orders"/)
  })

  it('rejects actions outside the plugin namespace and grants of foreign actions', () => {
    expect(() => validatePlugin(testPlugin('my-shop', { permissions: { actions: ['pages.publish'] as never[] } }))).toThrow(/must start with "my-shop."/)
    expect(() => validatePlugin(testPlugin('my-shop', {
      permissions: { actions: ['my-shop.items.read'] as never[], grants: { editor: ['pages.publish'] as never[] } }
    }))).toThrow(/not one of the plugin's own actions/)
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

  it('rejects duplicate method + path routes', () => {
    const handler = async () => null
    expect(() => validatePlugin(testPlugin('my-shop', {
      server: { routes: [{ method: 'GET', path: '/a', handler }, { method: 'GET', path: '/a', handler }] }
    }))).toThrow(/declared twice/)
  })

  it('allows cross-origin answers on public routes only (decision 0047)', () => {
    const handler = async () => null
    expect(() => validatePlugin(testPlugin('my-shop', {
      server: { routes: [{ method: 'GET', path: '/script.js', auth: 'session', crossOrigin: true, handler }] }
    }))).toThrow(/only public routes may be cross-origin/)
    expect(() => validatePlugin(testPlugin('my-shop', {
      server: { routes: [{ method: 'GET', path: '/script.js', auth: 'public', crossOrigin: true, rateLimit: { limit: 600, windowMs: 60_000, key: 'ip' }, handler }] }
    }))).not.toThrow()
  })

  it('requires a rate limit on public routes, counted by what callers cannot change, with a real limit and window (decision 0053)', () => {
    const handler = async () => null
    const routes = (...list: NonNullable<ShadePlugin['server']>['routes']) => ({ server: { routes: list } })
    expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'GET', path: '/stock', auth: 'public', handler }))))
      .toThrow(/GET \/stock: a public route needs a rate limit/)
    expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'GET', path: '/stock', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'visitor' }, handler }))))
      .toThrow(/only visitor routes can be limited per visitor/)
    expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'GET', path: '/mine', auth: 'session', rateLimit: { limit: 60, windowMs: 60_000, key: 'visitor' }, handler }))))
      .toThrow(/only visitor routes can be limited per visitor/)
    // A public route counts per IP only: a caller sending a new token each time would otherwise have no limit.
    expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'GET', path: '/stock', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'token' }, handler }))))
      .toThrow(/GET \/stock: a public route's rate limit counts per ip, not "token"/)
    expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'GET', path: '/mine', auth: 'visitor', rateLimit: { limit: 60, windowMs: 60_000, key: 'token' }, handler }))))
      .toThrow(/GET \/mine: a visitor route's rate limit counts per ip or visitor, not "token"/)
    // A limit that limits nothing: zero, negative, fractional, endless, or a window under a second.
    for (const [limit, windowMs] of [[0, 60_000], [-1, 60_000], [1.5, 60_000], [Infinity, 60_000], [Number.NaN, 60_000]]) {
      expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'GET', path: '/stock', auth: 'public', rateLimit: { limit: limit!, windowMs: windowMs!, key: 'ip' }, handler }))), String(limit))
        .toThrow(/rateLimit\.limit must be a whole number of at least 1/)
    }
    for (const windowMs of [0, 999, -60_000, 1500.5, Infinity]) {
      expect(() => validatePlugin(testPlugin('my-shop', routes({ method: 'GET', path: '/stock', auth: 'visitor', rateLimit: { limit: 5, windowMs, key: 'visitor' }, handler }))), String(windowMs))
        .toThrow(/rateLimit\.windowMs must be a whole number of at least 1000/)
    }
    expect(() => validatePlugin(testPlugin('my-shop', routes(
      { method: 'GET', path: '/stock', auth: 'public', rateLimit: { limit: 1, windowMs: 1000, key: 'ip' }, handler },
      { method: 'GET', path: '/mine', auth: 'visitor', rateLimit: { limit: 30, windowMs: 60_000, key: 'ip' }, handler },
      { method: 'GET', path: '/admin', auth: 'token', rateLimit: { limit: 30, windowMs: 60_000, key: 'token' }, handler }
    )))).not.toThrow()
    // A visitor route gets the default limit when it declares none.
    expect(() => validatePlugin(testPlugin('my-shop', routes(
      { method: 'GET', path: '/mine', auth: 'visitor', handler },
      { method: 'POST', path: '/mine', auth: 'visitor', rateLimit: { limit: 5, windowMs: 60_000, key: 'visitor' }, handler }
    )))).not.toThrow()
  })

  it('rejects an auth mode it does not know, and a visitor route that is a webhook', () => {
    const handler = async () => null
    expect(() => validatePlugin(testPlugin('my-shop', { server: { routes: [{ method: 'GET', path: '/x', auth: 'visitors' as never, handler }] } })))
      .toThrow(/auth "visitors" is not one of session, token, public, visitor/)
    expect(() => validatePlugin(testPlugin('my-shop', { server: { routes: [{ method: 'POST', path: '/hook', auth: 'visitor', webhook: { header: 'x-signature', secret: 'secret' }, handler }] } })))
      .toThrow(/a visitor route cannot be a webhook/)
  })

  it('refuses a table referring to visitor accounts unless a personal data source erases it (decision 0053)', () => {
    const notes = pgTable('my_shop_notes', { id: serial('id').primaryKey(), visitorId: visitorReference('visitor_id').notNull() })
    const db = { tables: { notes }, migrationsFolder: 'migrations' }
    const source = { key: 'notes', label: 'x', find: async () => [], erase: async () => 0 }
    expect(() => validatePlugin(testPlugin('my-shop', { db }))).toThrow(/table "my_shop_notes" refers to visitor accounts/)
    // Listed nowhere, or only in a source that keeps its records, is not enough.
    expect(() => validatePlugin(testPlugin('my-shop', { db, personalData: [source] }))).toThrow(/refers to visitor accounts/)
    expect(() => validatePlugin(testPlugin('my-shop', { db, personalData: [{ key: 'notes', label: 'x', find: async () => [], keepReason: 'x', tables: [notes] }] })))
      .toThrow(/refers to visitor accounts/)
    expect(() => validatePlugin(testPlugin('my-shop', { db, personalData: [{ ...source, tables: [notes] }] }))).not.toThrow()
    // A table without a visitor column needs nothing.
    const items = pgTable('my_shop_items', { id: serial('id').primaryKey() })
    expect(() => validatePlugin(testPlugin('my-shop', { db: { tables: { items }, migrationsFolder: 'migrations' } }))).not.toThrow()
  })

  it('rejects collection slugs without the plugin prefix and lists every problem at once', () => {
    const error = (() => {
      try {
        validatePlugin(testPlugin('my-shop', { collections: [{ slug: 'products' } as never], blocks: { definitions: [block('x')] } }))
      } catch (thrown) {
        return (thrown as Error).message
      }
    })()
    expect(error).toMatch(/collection "products"/)
    expect(error).toMatch(/block type "x"/)
  })

  it('rejects collections without their generated tables (decision 0044, point 9)', () => {
    const collection = { slug: 'my-shop-items' } as never
    expect(() => validatePlugin(testPlugin('my-shop', { collections: [collection] }))).toThrow(/"my-shop-items" has no tables: run shade-plugin collections/)
    expect(() => validatePlugin(testPlugin('my-shop', {
      collections: [collection],
      db: { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'my-shop-items': { main: {} } } }
    }))).not.toThrow()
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
      { payments: { onStatus: async () => {} } },
      { retention: [] },
      { personalData: [] },
      { consent: { categories: [] } },
      { contentSecurity: {} },
      { guards: async () => [] },
      { onEnable: async () => {} },
      { services: ['payments' as const] }
    ] as Partial<ShadePlugin>[]) {
      expect(() => setUploadedPlugins([uploaded(extra)]), Object.keys(extra)[0]).toThrow(/may only have/)
    }
    expect(() => setUploadedPlugins([uploaded({ services: ['email'], hooks: {} })])).not.toThrow()
    setUploadedPlugins([])
  })
})

describe('the SHADE versions a plugin works with (decision 0044)', () => {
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

  it('registers actions and grants (can() sees them afterwards)', async () => {
    await loadPlugins([testPlugin('grants-test')], { db: unusedDb, migrate: false, pluginsDir })
    expect(can({ role: 'editor' }, 'grants-test.items.read' as never)).toBe(true)
    expect(can({ role: 'editor' }, 'grants-test.items.manage' as never)).toBe(false)
    expect(can({ role: 'admin' }, 'grants-test.items.manage' as never)).toBe(true)
  })

  it('registers block definitions (getBlock returns them)', async () => {
    await loadPlugins([testPlugin('blocks-test', { blocks: { definitions: [block('blocks-test.card')] } })], { db: unusedDb, migrate: false, pluginsDir })
    expect(getBlock('blocks-test.card')?.label).toBe('Test block')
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

  it('refuses a part no kernel code or feature slot owns, instead of ignoring it (decision 0048)', () => {
    expect(() => validatePlugin({ ...testPlugin('unknown-part'), widgets: [] } as never)).toThrow(/"widgets" is not a part SHADE knows/)
  })

  it('prefixes job names with the plugin name', async () => {
    const loaded = await loadPlugins([testPlugin('jobs-test', { jobs: [{ name: 'tidy', intervalMs: 1000, run: async () => {} }] })], { db: unusedDb, migrate: false, pluginsDir })
    expect(loaded.jobs.map(job => job.name)).toEqual(['jobs-test.tidy'])
  })

  it('is all-or-nothing: a failing plugin leaves nothing registered', async () => {
    const good = testPlugin('all-or-nothing', { blocks: { definitions: [block('all-or-nothing.card')] } })
    const bad = testPlugin('media')
    await expect(loadPlugins([good, bad], { db: unusedDb, migrate: false, pluginsDir })).rejects.toThrow(/reserved/)
    expect(listActions()).not.toContain('all-or-nothing.items.read')
    expect(getBlock('all-or-nothing.card')).toBeUndefined()
  })

  it('refuses what a plugin declares twice, before anything registers (second architecture review)', () => {
    const twice = (extra: Partial<ShadePlugin>) => () => validatePlugin(testPlugin('twice', extra))
    expect(twice({ blocks: { definitions: [block('twice.card'), block('twice.card')] } })).toThrow(/block type "twice\.card" is declared twice/)
    expect(twice({ retention: [retentionKind, retentionKind] })).toThrow(/retention kind "items" is declared twice/)
    expect(twice({ jobs: [{ name: 'tidy', intervalMs: 1000, run: async () => {} }, { name: 'tidy', intervalMs: 5000, run: async () => {} }] })).toThrow(/job "tidy" is declared twice/)
    expect(twice({ db: { tables: {}, collectionTables: { pages: {} } } as never })).toThrow(/collection table "pages" must start with "twice-"/)
  })

  it('keeps the plugins loaded before when registering fails halfway', async () => {
    const before = testPlugin('before', { blocks: { definitions: [block('before.card')] } })
    await loadPlugins([before], { db: unusedDb, migrate: false, pluginsDir })
    // Taken outside any plugin, so validation cannot see it: the retention registry throws while registering.
    registerRetention({ ...retentionKind, key: 'broken.items' })
    try {
      const broken = testPlugin('broken', { blocks: { definitions: [block('broken.card')] }, retention: [retentionKind] })
      await expect(loadPlugins([before, broken], { db: unusedDb, migrate: false, pluginsDir })).rejects.toThrow(/already registered/)
      expect(getBlock('before.card')).toBeDefined()
      expect(getBlock('broken.card')).toBeUndefined()
      expect(can({ role: 'editor' }, 'before.items.read' as never)).toBe(true)
      expect(listActions()).not.toContain('broken.items.read')
    } finally {
      unregisterRetention('broken.items')
    }
  })

  it('refuses visitor routes in an uploaded plugin: they keep public and session routes (decision 0053)', async () => {
    const loaded = await loadPlugins([], { db: unusedDb, migrate: false, pluginsDir })
    const route = { method: 'GET' as const, path: '/mine', auth: 'visitor' as const, handler: async () => null }
    const upload = { name: 'upload-visitor', version: '1.0.0', description: 'x', sandbox: true, server: { routes: [route] } }
    expect(() => setUploadedPlugins([upload as never])).toThrow(/may only have public and session routes/)
    expect(matchPluginRoute(loaded.routes, 'GET', 'upload-visitor', '/mine')).toBeNull()
  })

  it('leaves no routes of an uploaded plugin whose slot fails', async () => {
    const loaded = await loadPlugins([], { db: unusedDb, migrate: false, pluginsDir })
    // Taken outside any plugin: setting the uploaded plugins' blocks throws.
    registerBlock(block('upload.card'))
    try {
      const route = { method: 'GET' as const, path: '/stats', auth: 'public' as const, rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' as const }, handler: async () => null }
      const uploadedBlock = { ...block('upload.card'), template: [{ type: 'hero' }] }
      const upload = { name: 'upload', version: '1.0.0', description: 'x', sandbox: true, server: { routes: [route] }, blocks: { definitions: [uploadedBlock] } }
      expect(() => setUploadedPlugins([upload as never])).toThrow(/already registered/)
      expect(matchPluginRoute(loaded.routes, 'GET', 'upload', '/stats')).toBeNull()
    } finally {
      unregisterBlock('upload.card')
    }
  })

  it('refuses to migrate a plugin without generated migrations', async () => {
    const table = pgTable('no_migrations_items', { id: serial('id').primaryKey() })
    await expect(loadPlugins([testPlugin('no-migrations', { db: { tables: { table }, migrationsFolder: 'migrations' } })], { db: unusedDb, migrate: true, pluginsDir }))
      .rejects.toThrow(/no migrations/)
  })

  it.skipIf(!TEST_DATABASE_URL)('runs plugin migrations with a per-plugin migrations table only when migrate is true', async () => {
    const test = await createTestDatabase()
    try {
      const items = pgTable('loader_test_items', { id: serial('id').primaryKey(), name: text('name').notNull() })
      const exists = async () => (await test.db.execute<{ found: string | null }>(sql`select to_regclass('loader_test_items') as found`))[0]?.found
      await loadPlugins([testPlugin('loader-test', { db: { tables: { items }, migrationsFolder: 'migrations' } })], { db: test.db, migrate: false, pluginsDir })
      expect(await exists()).toBeNull()
      resetPermissions()
      await loadPlugins([testPlugin('loader-test', { db: { tables: { items }, migrationsFolder: 'migrations' } })], { db: test.db, migrate: true, pluginsDir })
      expect(await exists()).toBe('loader_test_items')
      const history = await test.db.execute<{ found: string | null }>(sql`select to_regclass('drizzle.__drizzle_migrations_loader_test') as found`)
      expect(history[0]?.found).toBe('drizzle.__drizzle_migrations_loader_test')
    } finally {
      await test.drop()
    }
  }, 30_000)

  it.skipIf(!TEST_DATABASE_URL)('takes the migrations of a plugin from its own folder when it lives elsewhere (development mode)', async () => {
    const test = await createTestDatabase()
    try {
      resetPermissions()
      const items = pgTable('loader_test_items', { id: serial('id').primaryKey(), name: text('name').notNull() })
      await loadPlugins([testPlugin('loader-test', { db: { tables: { items }, migrationsFolder: 'migrations' } })], {
        db: test.db,
        migrate: true,
        pluginsDir: fileURLToPath(new URL('./nowhere', import.meta.url)),
        pluginDirs: { 'loader-test': `${pluginsDir}/loader-test` }
      })
      expect((await test.db.execute<{ found: string | null }>(sql`select to_regclass('loader_test_items') as found`))[0]?.found).toBe('loader_test_items')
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

describe('createHookRunner', () => {
  it('runs handlers in plugin order and keeps going after a failing one', async () => {
    const calls: string[] = []
    const onError = vi.fn()
    const runner = createHookRunner([
      { name: 'first', hooks: { onMediaUpload: async () => { calls.push('first') } } },
      { name: 'broken', hooks: { onMediaUpload: async () => { throw new Error('boom') } } },
      { name: 'last', hooks: { onMediaUpload: async () => { calls.push('last') } } }
    ], onError)
    await runner.run({} as ServiceContext, 'onMediaUpload', { media: {} as never })
    expect(calls).toEqual(['first', 'last'])
    expect(onError).toHaveBeenCalledWith('broken', 'onMediaUpload', expect.any(Error))
  })

  it('tells each handler which plugin it runs as (decision 0050)', async () => {
    const seen: (string | undefined)[] = []
    const runner = createHookRunner([
      { name: 'first', hooks: { onMediaUpload: async (ctx) => { seen.push(ctx.plugin) } } },
      { name: 'second', hooks: { onMediaUpload: async (ctx) => { seen.push(ctx.plugin) } } }
    ], vi.fn())
    const ctx = {} as ServiceContext
    await runner.run(ctx, 'onMediaUpload', { media: {} as never })
    expect(seen).toEqual(['first', 'second'])
    expect(ctx.plugin).toBeUndefined()
  })

  it('runs another plugin’s hook as that plugin when a plugin acting as itself caused it, else as the caller (decision 0055)', async () => {
    const seen: Record<string, ServiceContext['actor']> = {}
    const runner = createHookRunner([
      { name: 'alpha', hooks: { onMediaUpload: async (ctx) => { seen.alpha = ctx.actor } } },
      { name: 'beta', hooks: { onMediaUpload: async (ctx) => { seen.beta = ctx.actor } } }
    ], vi.fn())
    await runner.run({ actor: pluginActor('alpha') } as ServiceContext, 'onMediaUpload', { media: {} as never })
    expect(seen).toEqual({ alpha: pluginActor('alpha'), beta: pluginActor('beta') })
    // An editor caused it: every plugin's hook keeps the editor, with the editor's own rights.
    const editor = { id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Ed' } as const
    await runner.run({ actor: editor } as ServiceContext, 'onMediaUpload', { media: {} as never })
    expect(seen).toEqual({ alpha: editor, beta: editor })
  })
})

describe('consent categories', () => {
  const maps = { key: 'embed', label: { nl: 'Kaarten', en: 'Maps' }, description: { nl: 'Kaarten van Google laden.', en: 'Load maps from Google.' } }

  it('refuses categories without both languages or with the same key twice', () => {
    expect(() => validatePlugin(testPlugin('consent-bad', { consent: { categories: [{ ...maps, label: { nl: 'Kaarten' } as never }] } }))).toThrow(/Dutch and English/)
    expect(() => validatePlugin(testPlugin('consent-twice', { consent: { categories: [maps, maps] } }))).toThrow(/declared twice/)
  })

  it('gives the site the categories of plugins that are on, in the page language', async () => {
    await loadPlugins([testPlugin('consent-maps', { consent: { categories: [maps] } })], { db: unusedDb, migrate: false, pluginsDir })
    expect(publicConsentCategories('nl')).toEqual([{ key: 'consent-maps.embed', label: 'Kaarten', description: 'Kaarten van Google laden.' }])
    expect(publicConsentCategories('en')[0]?.label).toBe('Maps')
    setPluginSwitch(['consent-maps'], [])
    try {
      expect(publicConsentCategories('nl')).toEqual([])
    } finally {
      setPluginSwitch([], [])
    }
  })
})

describe('content security sources', () => {
  it('refuses sources that are not https host names', () => {
    for (const source of ['http://maps.example.com', 'https://maps.example.com/embed', '*', `'unsafe-inline'`, 'https://*']) {
      expect(() => validatePlugin(testPlugin('csp-bad', { contentSecurity: { site: { frame: [source] } } }))).toThrow(/https:\/\/ host names/)
    }
    expect(() => validatePlugin(testPlugin('csp-good', { contentSecurity: { site: { frame: ['https://*.maps.example.com'] }, admin: { img: ['https://tiles.example.com:8443'] } } }))).not.toThrow()
  })

  it('adds the sources of plugins that are on to the site, and of every plugin to the admin', async () => {
    await loadPlugins([
      testPlugin('csp-maps', { contentSecurity: { site: { frame: ['https://maps.example.com'], img: ['https://tiles.example.com'] }, admin: { img: ['https://tiles.example.com'] } } }),
      testPlugin('csp-video', { contentSecurity: { site: { frame: ['https://video.example.com', 'https://maps.example.com'] } } })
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

describe('startPluginJobs', () => {
  it('runs each job on its interval with a fresh context, never overlapping, and stops', async () => {
    vi.useFakeTimers()
    try {
      let running = 0
      let maxRunning = 0
      let runs = 0
      let release: () => void = () => {}
      const fakeDb = {
        transaction: async (work: (tx: unknown) => Promise<void>) => work({ execute: async () => [{ locked: true }] })
      }
      const contexts: string[] = []
      const stop = startPluginJobs([{
        name: 'demo.job',
        plugin: 'demo',
        intervalMs: 100,
        run: async () => {
          running++
          runs++
          maxRunning = Math.max(maxRunning, running)
          await new Promise<void>((resolve) => {
            release = resolve
          })
          running--
        }
      }], (name) => {
        contexts.push(name)
        return { db: fakeDb } as unknown as ServiceContext
      })
      await vi.advanceTimersByTimeAsync(350)
      expect(runs).toBe(1)
      release()
      await vi.advanceTimersByTimeAsync(100)
      expect(runs).toBe(2)
      expect(maxRunning).toBe(1)
      expect(contexts.every(name => name === 'demo.job')).toBe(true)
      stop()
      release()
      await vi.advanceTimersByTimeAsync(500)
      expect(runs).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('runs core jobs, which belong to no plugin, while the jobs of a switched-off plugin wait', async () => {
    vi.useFakeTimers()
    setPluginSwitch(['demo'], [])
    try {
      const fakeDb = { transaction: async (work: (tx: unknown) => Promise<void>) => work({ execute: async () => [{ locked: true }] }) }
      const core = vi.fn(async () => {})
      const plugin = vi.fn(async () => {})
      const stop = startPluginJobs([
        { name: 'retention.purge', intervalMs: 100, run: core },
        { name: 'demo.job', plugin: 'demo', intervalMs: 100, run: plugin }
      ], () => ({ db: fakeDb }) as unknown as ServiceContext)
      await vi.advanceTimersByTimeAsync(100)
      expect(core).toHaveBeenCalledTimes(1)
      expect(plugin).not.toHaveBeenCalled()
      stop()
    } finally {
      setPluginSwitch([], [])
      vi.useRealTimers()
    }
  })

  it('skips a run when another process holds the job lock, and reports errors', async () => {
    vi.useFakeTimers()
    try {
      const run = vi.fn(async () => {
        throw new Error('boom')
      })
      const onError = vi.fn()
      let locked = false
      const fakeDb = { transaction: async (work: (tx: unknown) => Promise<void>) => work({ execute: async () => [{ locked }] }) }
      const stop = startPluginJobs([{ name: 'demo.locked', plugin: 'demo', intervalMs: 100, run }], () => ({ db: fakeDb }) as unknown as ServiceContext, onError)
      await vi.advanceTimersByTimeAsync(100)
      expect(run).not.toHaveBeenCalled()
      locked = true
      await vi.advanceTimersByTimeAsync(100)
      expect(run).toHaveBeenCalledTimes(1)
      expect(onError).toHaveBeenCalledWith('demo.locked', expect.any(Error))
      stop()
    } finally {
      vi.useRealTimers()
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
    const plugin = testPlugin('again', { blocks: { definitions: [block('again.card')] }, retention: [kept] })
    await loadPlugins([plugin], { db: unusedDb, migrate: false, pluginsDir })
    await loadPlugins([plugin], { db: unusedDb, migrate: false, pluginsDir })
    expect(can({ role: 'editor' }, 'again.items.read' as never)).toBe(true)
    expect(getBlock('again.card')).toBeDefined()
    expect(retentionTargets().filter(target => target.key === 'again.items')).toHaveLength(1)
  })

  it('writes keys only SHADE uses short, and registers them under the plugin’s name', async () => {
    expect(() => validatePlugin(testPlugin('short', { retention: [{ ...kept, key: 'short.items' }] }))).toThrow(/retention kind "short\.items" must be a short key/)
    expect(() => validatePlugin(testPlugin('short', { jobs: [{ name: 'Tidy Up', intervalMs: 1000, run: async () => {} }] }))).toThrow(/job "Tidy Up" must be a short key/)
    expect(() => validatePlugin(testPlugin('short', { retention: [{ ...kept, defaultDays: 1 }] }))).toThrow(/its default is below its minimum/)
    await loadPlugins([testPlugin('short', { retention: [kept] })], { db: unusedDb, migrate: false, pluginsDir })
    expect(retentionTargets().map(target => target.key)).toContain('short.items')
  })

  it('refuses a name another plugin registered', async () => {
    const tool = (name: string) => ({ spec: { name, description: 't', action: 'one.items.read' as never, readOnly: true, input: z.object({}), handler: async () => null }, exposure: 'safe-for-ai' as const })
    const one = testPlugin('one', { mcp: { tools: [tool('one_list')] } })
    await loadPlugins([one], { db: unusedDb, migrate: false, pluginsDir })
    await expect(loadPlugins([one, testPlugin('one-more', {
      permissions: { actions: ['one-more.items.read'] as never[], grants: { ai: ['one-more.items.read'] as never[] } },
      blocks: { definitions: [block('one.card')] }
    })], { db: unusedDb, migrate: false, pluginsDir })).rejects.toThrow(/block type "one\.card" must start with "one-more\."/)
  })

  it('registers the content model with the plugins’ collections, and refuses one that does not fit', async () => {
    const collection = { slug: 'shelf-items', labels: { singular: 'Item', plural: 'Items' }, fields: [{ kind: 'text', name: 'title', label: 'Title' }] } as never
    const tables = { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'shelf-items': { main: {} } } }
    await loadPlugins([testPlugin('shelf', { collections: [collection], db: tables })], { db: unusedDb, migrate: false, pluginsDir })
    expect(getCollection('shelf-items')?.labels.plural).toBe('Items')
    expect(getCollection('pages')).toBeDefined()
    expect(can({ role: 'admin' }, 'collections.shelf-items.read' as never)).toBe(true)

    const broken = { slug: 'shelf-items', labels: { singular: 'Item', plural: 'Items' }, fields: [{ kind: 'relation', name: 'owner', label: 'Owner', to: 'nowhere' }] } as never
    await expect(loadPlugins([testPlugin('shelf', { collections: [broken], db: tables })], { db: unusedDb, migrate: false, pluginsDir }))
      .rejects.toThrow(/The plugins do not fit together/)
  })
})

describe('a plugin acting as itself, with what it declares in uses (decision 0055)', () => {
  afterEach(async () => {
    await loadPlugins([], { db: unusedDb, migrate: false, pluginsDir })
    clearCollections()
  })

  it('gives the plugin’s actor exactly its uses: nothing by default, nothing another plugin declared', async () => {
    await loadPlugins([
      testPlugin('reader', { uses: ['collections.posts.read', 'media.read', 'reader.items.manage'] as never[] }),
      testPlugin('quiet')
    ], { db: unusedDb, migrate: false, pluginsDir })
    const reader = pluginActor('reader')
    expect(reader).toEqual({ id: '00000000-0000-0000-0000-000000000000', role: 'plugin', name: 'plugin:reader', plugin: 'reader' })
    expect(can(reader, 'collections.posts.read' as never)).toBe(true)
    expect(can(reader, 'media.read')).toBe(true)
    expect(can(reader, 'reader.items.manage' as never)).toBe(true)
    // Not declared: refused, though an editor may.
    expect(can(reader, 'collections.posts.publish' as never)).toBe(false)
    expect(can(reader, 'reader.items.read' as never)).toBe(false)
    expect(can(reader, 'site.read')).toBe(false)
    expect(can({ role: 'editor' }, 'collections.posts.publish' as never)).toBe(true)
    // Another plugin's actor holds nothing of it, and a plugin actor without a plugin's name nothing at all.
    expect(can(pluginActor('quiet'), 'collections.posts.read' as never)).toBe(false)
    expect(can({ role: 'plugin' }, 'collections.posts.read' as never)).toBe(false)
    expect(pluginGrantsOf('reader')).toEqual(['collections.posts.read', 'media.read', 'reader.items.manage'])
  })

  it('forgets the grants when the catalog loads again without them', async () => {
    await loadPlugins([testPlugin('fickle', { uses: ['collections.posts.read'] as never[] })], { db: unusedDb, migrate: false, pluginsDir })
    expect(can(pluginActor('fickle'), 'collections.posts.read' as never)).toBe(true)
    await loadPlugins([testPlugin('fickle')], { db: unusedDb, migrate: false, pluginsDir })
    expect(can(pluginActor('fickle'), 'collections.posts.read' as never)).toBe(false)
  })

  it('can never grant what stays with admins: users, roles, tokens, settings, theme, plugins, the logs, forms, the rest of MCP’s forbidden list', () => {
    const named = ['users.manage', 'users.read', 'tokens.manage', 'roles.create', 'settings.update', 'settings.read', 'plugins.manage', 'plugins.read', 'errors.manage', 'errors.read', 'audit.read', 'theme.update', 'private.read']
    // The forms collection reaches the visitors' submissions (personal data) and where notifications go.
    const forms = ['read', 'create', 'update', 'publish', 'delete'].map(verb => `collections.forms.${verb}`)
    // Everything MCP never reaches either, but uploading media and publishing and deleting pages (decided with Dimitri).
    const mcp = MCP_FORBIDDEN_ACTIONS.filter(action => !PLUGIN_GRANTABLE_MCP_FORBIDDEN.includes(action))
    expect(MCP_FORBIDDEN_ACTIONS.length - mcp.length).toBe(3)
    for (const action of [...named, ...forms, ...mcp]) {
      expect(isForbiddenToPlugins(action), action).toBe(true)
      expect(() => validatePlugin(testPlugin('greedy', { uses: [action] as never[] })), action).toThrow(`"${action}" can never be granted to a plugin`)
    }
    // And `can` refuses them, whatever was set.
    expect(can(pluginActor('greedy'), 'users.manage')).toBe(false)
    // What a plugin may be granted of core's own actions, for the record.
    expect(CORE_ACTIONS.filter(action => !isForbiddenToPlugins(action))).toEqual(['site.read', 'media.read', 'media.upload', 'media.update', 'theme.read'])
    // Collections' publish and delete are grantable, the site's pages included: the content services are for them.
    for (const action of ['collections.posts.publish', 'collections.posts.delete', 'collections.pages.publish', 'collections.pages.delete']) {
      expect(isForbiddenToPlugins(action), action).toBe(false)
      expect(() => validatePlugin(testPlugin('publisher', { uses: [action] as never[] })), action).not.toThrow()
    }
    expect(() => validatePlugin(testPlugin('uploader', { uses: ['media.upload'] as never[] }))).not.toThrow()
  })

  it('refuses another plugin’s actions, undeclared own actions, repeats and what is not a list', () => {
    expect(() => validatePlugin(testPlugin('nosy', { uses: ['other.items.read'] as never[] }))).toThrow('"other.items.read" in uses is not a core action, a collection\'s or one of the plugin\'s own')
    expect(() => validatePlugin(testPlugin('nosy', { uses: ['nosy.secret.read'] as never[] }))).toThrow('"nosy.secret.read" in uses is not one of the plugin\'s own actions')
    expect(() => validatePlugin(testPlugin('nosy', { uses: ['media.read', 'media.read'] as never[] }))).toThrow('use "media.read" is declared twice')
    expect(() => validatePlugin(testPlugin('nosy', { uses: 'media.read' as never }))).toThrow('uses must be a list of actions')
    expect(() => validatePlugin(testPlugin('nosy', { uses: ['collections.posts.burn'] as never[] }))).toThrow('not a core action')
  })

  it('refuses an action SHADE does not know at load, and keeps the plugins loaded before', async () => {
    await loadPlugins([testPlugin('steady', { uses: ['collections.posts.read'] as never[] })], { db: unusedDb, migrate: false, pluginsDir })
    await expect(loadPlugins([testPlugin('steady', { uses: ['collections.posts.read'] as never[] }), testPlugin('typo', { uses: ['collections.postz.read'] as never[] })], { db: unusedDb, migrate: false, pluginsDir }))
      .rejects.toThrow('Plugin "typo": "collections.postz.read" in uses is not an action SHADE knows')
    expect(can(pluginActor('steady'), 'collections.posts.read' as never)).toBe(true)
    expect(can(pluginActor('typo'), 'collections.posts.read' as never)).toBe(false)
  })

  it('grants core’s collections and the plugin’s own, never another plugin’s', async () => {
    const collection = (slug: string) => ({ slug, labels: { singular: 'Item', plural: 'Items' }, fields: [{ kind: 'text', name: 'title', label: 'Title' }] }) as never
    const shelf = testPlugin('shelf', { collections: [collection('shelf-items')], db: { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'shelf-items': { main: {} } } } as never, uses: ['collections.shelf-items.read', 'collections.posts.read'] as never[] })
    await loadPlugins([shelf], { db: unusedDb, migrate: false, pluginsDir })
    expect(can(pluginActor('shelf'), 'collections.shelf-items.read' as never)).toBe(true)
    await expect(loadPlugins([shelf, testPlugin('snoop', { uses: ['collections.shelf-items.delete'] as never[] })], { db: unusedDb, migrate: false, pluginsDir }))
      .rejects.toThrow('Plugin "snoop": "collections.shelf-items.delete" in uses is a collection of the shelf plugin')
    // The load before stays.
    expect(can(pluginActor('shelf'), 'collections.shelf-items.read' as never)).toBe(true)
    expect(can(pluginActor('snoop'), 'collections.shelf-items.delete' as never)).toBe(false)
  })

  it('refuses default grants to the plugin role: no plugin grants every plugin', () => {
    expect(() => validatePlugin(testPlugin('lavish', { permissions: { actions: ['lavish.items.read'] as never[], grants: { plugin: ['lavish.items.read'] } as never } })))
      .toThrow('cannot grant to the plugin role')
  })

  it('leaves uses to plugins with full access: an uploaded plugin may not declare them (platform plan, rule 3)', () => {
    const sandboxed = testPlugin('boxed', { permissions: undefined, uses: ['collections.posts.read'] as never[], server: { routes: [] } })
    expect(() => setUploadedPlugins([sandboxed])).toThrow('may only have settings, routes, hooks, email and blocks')
  })

  it('leaves form submissions to plugins with full access, and needs an onSubmission function (decision 0055)', () => {
    const onSubmission = async () => {}
    const boxed = testPlugin('boxed', { permissions: undefined, forms: { onSubmission }, server: { routes: [] } } as never)
    expect(() => setUploadedPlugins([boxed])).toThrow('may only have settings, routes, hooks, email and blocks')
    expect(() => validatePlugin(testPlugin('leads', { forms: { onSubmission: 'yes' } } as never))).toThrow('forms needs an onSubmission function')
    expect(() => validatePlugin(testPlugin('leads', { forms: { onSubmission } } as never))).not.toThrow()
  })
})

describe('plugins that build on other plugins, and the collections they share (decision 0057)', () => {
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
    // Within one major version (decision 0057): an exact version, a caret range (for 0.x within the minor) or a tilde range.
    expect(() => validatePlugin(testPlugin('needy', { requires: { 'shelf': '^1.0.0', 'shelf-extra': '~1.2.0', 'shelf-plus': '1.2.0', 'shelf-zero': '^0.2.0' } }))).not.toThrow()
    // Not *, x, an open end or a range across major versions, each refused naming the plugins and the rule.
    for (const range of ['*', 'x', '1.x', '>=1.0.0', '>1.0.0', '>=1.0.0 <3.0.0', '1.x || 2.x', '^1.0.0 || ^2.0.0']) {
      expect(() => validatePlugin(testPlugin('needy', { requires: { shelf: range } })), range)
        .toThrow(`Plugin "needy" requires "shelf" "${range}": a plugin requires another with a range within one major version of it, an exact version (1.2.0), ^1.2.0 or ~1.2.0 (decision 0057)`)
    }
  })

  it('refuses to share what is not its own collection or visitor group, or anything but collections and visitor groups', () => {
    expect(() => validatePlugin(provider('shelf', ['shelf-items'], ['posts']))).toThrow('shares.collections: "posts" is not one of the plugin\'s own collections')
    expect(() => validatePlugin(testPlugin('shelf', { shares: { visitorGroups: ['staff'] } }))).toThrow('shares.visitorGroups: "staff" is not one of the plugin\'s own visitor groups')
    expect(() => validatePlugin(testPlugin('shelf', { shares: { visitorGroups: ['staff'] }, visitorGroups: { staff: { abilities: ['items.read'] } } }))).not.toThrow()
    expect(() => validatePlugin(testPlugin('shelf', { shares: { forms: ['contact'] } as never }))).toThrow('shares.forms: a plugin can share only its collections and its visitor groups')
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
    const user = testPlugin('reader', { uses: ['collections.constructor-items.read'] as never[] })
    expect(sharedUseProblems([owner, user]).map(entry => entry.plugin)).toEqual(['reader'])
  })

  it('leaves requires and shares to plugins with full access: an uploaded plugin may not declare them', () => {
    expect(() => setUploadedPlugins([testPlugin('boxed', { permissions: undefined, requires: { base: '^1.0.0' }, server: { routes: [] } })])).toThrow('may only have settings, routes, hooks, email and blocks')
    expect(() => setUploadedPlugins([testPlugin('boxed', { permissions: undefined, shares: { collections: [] }, server: { routes: [] } })])).toThrow('may only have settings, routes, hooks, email and blocks')
  })
})

describe('jobs run as their plugin, never as an admin (decision 0055)', () => {
  it('hands a plugin’s job its own actor whatever the context factory gives, and core’s jobs the factory’s', async () => {
    vi.useFakeTimers()
    try {
      const fakeDb = { transaction: async (work: (tx: unknown) => Promise<void>) => work({ execute: async () => [{ locked: true }] }) }
      const seen: Record<string, ServiceContext['actor']> = {}
      let made: { plugin: string | null, ctxPlugin: string | undefined, inTransaction: boolean } | undefined
      const admin = { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'system' } as const
      const stop = startPluginJobs([
        { name: 'retention.purge', intervalMs: 100, run: async (ctx) => {
          seen.core = ctx.actor
        } },
        { name: 'demo.sync', plugin: 'demo', intervalMs: 100, run: async (ctx) => {
          seen.plugin = ctx.actor
          made = { plugin: pluginOfContext(ctx), ctxPlugin: ctx.plugin, inTransaction: ctx.db !== fakeDb as unknown }
        } }
      ], () => ({ db: fakeDb, actor: admin }) as unknown as ServiceContext)
      await vi.advanceTimersByTimeAsync(100)
      stop()
      expect(seen.core).toEqual(admin)
      expect(seen.plugin).toEqual(pluginActor('demo'))
      // A context core made for the plugin (so actAsPlugin takes it), on the job's transaction.
      expect(made).toEqual({ plugin: 'demo', ctxPlugin: 'demo', inTransaction: true })
      expect(can(seen.plugin, 'users.manage')).toBe(false)
      expect(can(seen.plugin, 'site.read')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

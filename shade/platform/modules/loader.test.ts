import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { pgTable, serial, text } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineBlock } from '../../blocks/define'
import { getBlock } from '../../blocks/registry'
import { MCP_TOOLS } from '../../features/ai/server/mcp/tools'
import { createTestDatabase, TEST_DATABASE_URL } from '../db/testing'
import { createHookRunner } from '../hooks'
import type { ServiceContext } from '../context'
import { can, listActions, resetPermissions } from '../permissions'
import type { ShadeModule } from './define'
import { loadModules, matchModuleRoute, startModuleJobs, validateModule } from './loader'

const modulesDir = fileURLToPath(new URL('./fixtures', import.meta.url))
const unusedDb = {} as never

/** A small valid module; tests break one rule at a time. Names are unique per test (registries are global). */
function testModule(name: string, extra: Partial<ShadeModule> = {}): ShadeModule {
  return {
    name,
    version: '1.0.0',
    description: 'Test module',
    permissions: {
      actions: [`${name}.items.read`, `${name}.items.manage`] as never[],
      grants: { editor: [`${name}.items.read`] as never[], ai: [`${name}.items.read`] as never[] }
    },
    server: {
      routes: [
        { method: 'GET', path: '/items', handler: async () => [] },
        { method: 'GET', path: '/items/:id', handler: async () => null },
        { method: 'POST', path: '/items', auth: 'public', handler: async () => null }
      ]
    },
    ...extra
  }
}

const tool = (name: string, action: string, readOnly = true) => ({
  spec: { name, description: 'test', action: action as never, readOnly, input: z.object({}), handler: async () => null },
  exposure: 'safe-for-ai' as const
})

const block = (type: string) => defineBlock({
  type,
  label: 'Test block',
  category: 'content',
  props: z.object({}),
  defaultProps: {},
  fields: []
} as never)

afterEach(() => resetPermissions())

describe('validateModule', () => {
  it('rejects a name that is not kebab-case or collides with a core namespace (pages, media, …)', () => {
    expect(() => validateModule(testModule('Bad_Name'))).toThrow(/kebab-case/)
    expect(() => validateModule(testModule('media'))).toThrow(/reserved/)
    expect(() => validateModule(testModule('collections'))).toThrow(/reserved/)
  })

  it('rejects tables not prefixed with <snake_name>_', () => {
    const table = pgTable('items', { id: serial('id').primaryKey() })
    expect(() => validateModule(testModule('my-shop', { db: { tables: { table }, migrationsFolder: 'migrations' } })))
      .toThrow(/table "items" must start with "my_shop_"/)
  })

  it('rejects block types not prefixed with <name>.', () => {
    expect(() => validateModule(testModule('my-shop', { blocks: { definitions: [block('hero-2')] } }))).toThrow(/block type "hero-2"/)
  })

  it('rejects admin pages outside /modules/<name>/', () => {
    expect(() => validateModule(testModule('my-shop', { admin: { pages: [{ path: '/orders', file: 'src/admin/Orders.vue' }] } })))
      .toThrow(/admin page "\/orders"/)
  })

  it('rejects actions outside the module namespace and grants of foreign actions', () => {
    expect(() => validateModule(testModule('my-shop', { permissions: { actions: ['pages.publish'] as never[] } }))).toThrow(/must start with "my-shop."/)
    expect(() => validateModule(testModule('my-shop', {
      permissions: { actions: ['my-shop.items.read'] as never[], grants: { editor: ['pages.publish'] as never[] } }
    }))).toThrow(/not one of the module's own actions/)
  })

  it('rejects safe-for-ai MCP tools whose action is not granted to ai or is forbidden', () => {
    expect(() => validateModule(testModule('my-shop', { mcp: { tools: [tool('my_shop_manage', 'my-shop.items.manage', false)] } })))
      .toThrow(/not granted to ai/)
    expect(() => validateModule(testModule('my-shop', { mcp: { tools: [tool('my_shop_publish', 'pages.publish', false)] } })))
      .toThrow(/never allowed over MCP/)
    expect(() => validateModule(testModule('my-shop', { mcp: { tools: [tool('list_pages', 'my-shop.items.read')] } })))
      .toThrow(/must start with "my_shop_"/)
    expect(() => validateModule(testModule('my-shop', { mcp: { tools: [tool('my_shop_list', 'my-shop.items.read')] } }))).not.toThrow()
  })

  it('rejects duplicate method + path routes', () => {
    const handler = async () => null
    expect(() => validateModule(testModule('my-shop', {
      server: { routes: [{ method: 'GET', path: '/a', handler }, { method: 'GET', path: '/a', handler }] }
    }))).toThrow(/declared twice/)
  })

  it('rejects collection slugs without the module prefix and lists every problem at once', () => {
    const error = (() => {
      try {
        validateModule(testModule('my-shop', { collections: [{ slug: 'products' } as never], blocks: { definitions: [block('x')] } }))
      } catch (thrown) {
        return (thrown as Error).message
      }
    })()
    expect(error).toMatch(/collection "products"/)
    expect(error).toMatch(/block type "x"/)
  })
})

describe('loadModules', () => {
  it('rejects duplicate module names', async () => {
    await expect(loadModules({ modules: [testModule('twice'), testModule('twice')] }, { db: unusedDb, migrate: false, modulesDir }))
      .rejects.toThrow(/enabled twice/)
  })

  it('registers actions and grants (can() sees them afterwards)', async () => {
    await loadModules({ modules: [testModule('grants-test')] }, { db: unusedDb, migrate: false, modulesDir })
    expect(can({ role: 'editor' }, 'grants-test.items.read' as never)).toBe(true)
    expect(can({ role: 'editor' }, 'grants-test.items.manage' as never)).toBe(false)
    expect(can({ role: 'admin' }, 'grants-test.items.manage' as never)).toBe(true)
  })

  it('registers block definitions (getBlock returns them)', async () => {
    await loadModules({ modules: [testModule('blocks-test', { blocks: { definitions: [block('blocks-test.card')] } })] }, { db: unusedDb, migrate: false, modulesDir })
    expect(getBlock('blocks-test.card')?.label).toBe('Test block')
  })

  it('exposes only safe-for-ai module tools next to MCP_TOOLS', async () => {
    const loaded = await loadModules({
      modules: [testModule('tools-test', {
        mcp: { tools: [tool('tools_test_list', 'tools-test.items.read'), { ...tool('tools_test_all', 'tools-test.items.read'), exposure: 'admin-only' }] }
      })]
    }, { db: unusedDb, migrate: false, modulesDir })
    expect(loaded.mcpTools.map(spec => spec.name)).toEqual([...MCP_TOOLS.map(spec => spec.name), 'tools_test_list'])
  })

  it('prefixes job names with the module name', async () => {
    const loaded = await loadModules({ modules: [testModule('jobs-test', { jobs: [{ name: 'tidy', intervalMs: 1000, run: async () => {} }] })] }, { db: unusedDb, migrate: false, modulesDir })
    expect(loaded.jobs.map(job => job.name)).toEqual(['jobs-test.tidy'])
  })

  it('is all-or-nothing: a failing module leaves nothing registered', async () => {
    const good = testModule('all-or-nothing', { blocks: { definitions: [block('all-or-nothing.card')] } })
    const bad = testModule('media')
    await expect(loadModules({ modules: [good, bad] }, { db: unusedDb, migrate: false, modulesDir })).rejects.toThrow(/reserved/)
    expect(listActions()).not.toContain('all-or-nothing.items.read')
    expect(getBlock('all-or-nothing.card')).toBeUndefined()
  })

  it('refuses to migrate a module without generated migrations', async () => {
    const table = pgTable('no_migrations_items', { id: serial('id').primaryKey() })
    await expect(loadModules({ modules: [testModule('no-migrations', { db: { tables: { table }, migrationsFolder: 'migrations' } })] }, { db: unusedDb, migrate: true, modulesDir }))
      .rejects.toThrow(/no migrations/)
  })

  it.skipIf(!TEST_DATABASE_URL)('runs module migrations with a per-module migrations table only when migrate is true', async () => {
    const test = await createTestDatabase()
    try {
      const items = pgTable('loader_test_items', { id: serial('id').primaryKey(), name: text('name').notNull() })
      const exists = async () => (await test.db.execute<{ found: string | null }>(sql`select to_regclass('loader_test_items') as found`))[0]?.found
      await loadModules({ modules: [testModule('loader-test', { db: { tables: { items }, migrationsFolder: 'migrations' } })] }, { db: test.db, migrate: false, modulesDir })
      expect(await exists()).toBeNull()
      resetPermissions()
      await loadModules({ modules: [testModule('loader-test', { db: { tables: { items }, migrationsFolder: 'migrations' } })] }, { db: test.db, migrate: true, modulesDir })
      expect(await exists()).toBe('loader_test_items')
      const history = await test.db.execute<{ found: string | null }>(sql`select to_regclass('drizzle.__drizzle_migrations_loader_test') as found`)
      expect(history[0]?.found).toBe('drizzle.__drizzle_migrations_loader_test')
    } finally {
      await test.drop()
    }
  })
})

describe('matchModuleRoute', () => {
  const routesOf = async (name: string) => (await loadModules({ modules: [testModule(name)] }, { db: unusedDb, migrate: false, modulesDir })).routes

  it('matches method and exact path', async () => {
    const routes = await routesOf('match-a')
    expect(matchModuleRoute(routes, 'GET', 'match-a', '/items')?.route.path).toBe('/items')
    expect(matchModuleRoute(routes, 'post', 'match-a', '/items')?.route.auth).toBe('public')
  })

  it('captures :param segments', async () => {
    const routes = await routesOf('match-b')
    expect(matchModuleRoute(routes, 'GET', 'match-b', '/items/a%20b')?.params).toEqual({ id: 'a b' })
  })

  it('returns null for unknown module, path or method', async () => {
    const routes = await routesOf('match-c')
    expect(matchModuleRoute(routes, 'GET', 'other', '/items')).toBeNull()
    expect(matchModuleRoute(routes, 'GET', 'match-c', '/nope')).toBeNull()
    expect(matchModuleRoute(routes, 'DELETE', 'match-c', '/items')).toBeNull()
    expect(matchModuleRoute(routes, 'GET', 'match-c', '/items/1/extra')).toBeNull()
  })
})

describe('createHookRunner', () => {
  it('runs handlers in module order and keeps going after a failing one', async () => {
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
})

describe('startModuleJobs', () => {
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
      const stop = startModuleJobs([{
        name: 'demo.job',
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

  it('skips a run when another process holds the job lock, and reports errors', async () => {
    vi.useFakeTimers()
    try {
      const run = vi.fn(async () => {
        throw new Error('boom')
      })
      const onError = vi.fn()
      let locked = false
      const fakeDb = { transaction: async (work: (tx: unknown) => Promise<void>) => work({ execute: async () => [{ locked }] }) }
      const stop = startModuleJobs([{ name: 'demo.locked', intervalMs: 100, run }], () => ({ db: fakeDb }) as unknown as ServiceContext, onError)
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

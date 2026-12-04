import { fileURLToPath } from 'node:url'
import * as z from 'zod'
import { afterEach, describe, expect, it } from 'vitest'
import { contributionIssues, defineModule, loadModules, matchModuleRoute, moduleContributions, setUntrustedModules } from '../../../kernel/modules/index.ts'
import type { ModuleRoute, ShadeModule } from '../../../kernel/modules/define.ts'
import { isAvailable, isInstalledModuleOn, installedModuleOf, setCatalogSwitch, setModuleRequirements, setInstalledModuleSwitch } from '../../../kernel/modules/switch.ts'

const modulesDir = fileURLToPath(new URL('../../testing/fixtures/modules', import.meta.url))
const unusedDb = {} as never

afterEach(async () => {
  setUntrustedModules([])
  await loadModules([], { db: unusedDb, migrate: false, modulesDir })
  setModuleRequirements([])
  setInstalledModuleSwitch([], [])
})

const route = (method: ModuleRoute['method'], path: string): ModuleRoute => ({ method, path, handler: async () => null }) as ModuleRoute
const withRoutes = (name: string, routes: ModuleRoute[]) => defineModule({ name, version: '1.0.0', description: 'Routes', server: { routes } })

describe('installedModuleOf cache', () => {
  it('forgets an owner when the plugin set changes', () => {
    setInstalledModuleSwitch(['shop'], ['shop'])
    expect(installedModuleOf('shop-items')).toBe('shop')
    expect(installedModuleOf('shop.read')).toBe('shop')
    setInstalledModuleSwitch(['blog'], ['blog'])
    expect(installedModuleOf('shop-items')).toBeUndefined()
    expect(installedModuleOf('shop.read')).toBeUndefined()
    expect(installedModuleOf('blog-posts')).toBe('blog')
    setInstalledModuleSwitch(['shop', 'shop-extra'], ['shop', 'shop-extra'])
    expect(installedModuleOf('shop-extra-items')).toBe('shop-extra')
    setCatalogSwitch([], [])
    expect(installedModuleOf('shop-extra-items')).toBeUndefined()
    setCatalogSwitch(['shop'], ['shop'])
    expect(installedModuleOf('shop-extra-items')).toBe('shop')
    setInstalledModuleSwitch([], [])
    expect(installedModuleOf('shop-extra-items')).toBeUndefined()
  })

  it('reads a plugin that is switched off as that plugin, never as core, at once', () => {
    setInstalledModuleSwitch(['shop', 'blog'], ['shop', 'blog'])
    expect(isAvailable('shop.read')).toBe(true)
    expect(isAvailable('shop-items')).toBe(true)
    setInstalledModuleSwitch(['shop', 'blog'], ['blog'])
    expect(installedModuleOf('shop-items')).toBe('shop')
    expect(isAvailable('shop.read')).toBe(false)
    expect(isAvailable('shop-items')).toBe(false)
    setCatalogSwitch(['shop', 'blog'], ['shop', 'blog'])
    expect(isAvailable('shop-items')).toBe(true)
  })

  it('follows a change of the requirements through isAvailable', () => {
    setInstalledModuleSwitch(['shop', 'pay'], ['shop', 'pay'])
    expect(isAvailable('shop.read')).toBe(true)
    setModuleRequirements([['shop', ['pay']]])
    setInstalledModuleSwitch(['shop', 'pay'], ['shop'])
    expect(isAvailable('shop.read')).toBe(false)
    expect(isInstalledModuleOn('shop')).toBe(false)
  })
})

describe('installedModuleOf cache bounds', () => {
  it('answers for ids too long to remember, and for each one anew', () => {
    const long = `shop-${'x'.repeat(300)}`
    setInstalledModuleSwitch(['shop'], ['shop'])
    expect(installedModuleOf(long)).toBe('shop')
    setInstalledModuleSwitch(['blog'], ['blog'])
    expect(installedModuleOf(long)).toBeUndefined()
    expect(installedModuleOf(`other-${'y'.repeat(300)}`)).toBeUndefined()
  })
})

describe('moduleContributions cache', () => {
  let parses = 0
  const schema = z.array(z.object({ name: z.string() })).refine(() => {
    parses++
    return true
  })
  const editor = defineModule({ name: 'editor', version: '1.0.0', description: 'Builds', accepts: { parts: schema } })
  const shop = defineModule({ name: 'shop', version: '1.0.0', description: 'Sells', contributes: { editor: { parts: [{ name: 'cart' }] } } })
  const options = { db: unusedDb, migrate: false, modulesDir }
  const names = () => moduleContributions('editor', 'parts').map(contribution => contribution.plugin)

  it('parses once per receiver and key while nothing changes', async () => {
    await loadModules([editor, shop], options)
    setInstalledModuleSwitch(['editor', 'shop'], ['editor', 'shop'])
    parses = 0
    for (let i = 0; i < 20; i++) {
      expect(names()).toEqual(['shop'])
      expect(contributionIssues('editor', 'parts')).toEqual([])
    }
    expect(parses).toBe(1)
  })

  it('hands every caller its own list: changing one answer changes nobody else’s', async () => {
    await loadModules([editor, shop], options)
    setInstalledModuleSwitch(['editor', 'shop'], ['editor', 'shop'])
    moduleContributions('editor', 'parts').length = 0
    moduleContributions('editor', 'parts')[0]!.plugin = 'changed'
    expect(names()).toEqual(['shop'])
  })

  it('drops a giver or receiver switched off at once, and brings it back when it is switched on', async () => {
    await loadModules([editor, shop], options)
    setInstalledModuleSwitch(['editor', 'shop'], ['editor', 'shop'])
    expect(names()).toEqual(['shop'])
    setInstalledModuleSwitch(['editor', 'shop'], ['editor'])
    expect(names()).toEqual([])
    setInstalledModuleSwitch(['editor', 'shop'], ['shop'])
    expect(names()).toEqual([])
    setCatalogSwitch(['editor', 'shop'], ['editor', 'shop'])
    expect(names()).toEqual(['shop'])
    setCatalogSwitch(['editor'], ['editor'])
    expect(names()).toEqual([])
  })

  it('drops the contributions of a plugin whose requirement went off', async () => {
    await loadModules([editor, shop], options)
    setInstalledModuleSwitch(['editor', 'shop', 'pay'], ['editor', 'shop'])
    expect(names()).toEqual(['shop'])
    setModuleRequirements([['shop', ['pay']]])
    expect(names()).toEqual([])
    setModuleRequirements([])
    expect(names()).toEqual(['shop'])
  })

  it('hands out values nobody can change', async () => {
    await loadModules([editor, shop], options)
    setInstalledModuleSwitch(['editor', 'shop'], ['editor', 'shop'])
    const [given] = moduleContributions<{ name: string }[]>('editor', 'parts')
    expect(Object.isFrozen(given!.value)).toBe(true)
    expect(Object.isFrozen(given!.value[0])).toBe(true)
    const change = () => {
      given!.value[0]!.name = 'changed'
    }
    expect(change).toThrow(TypeError)
    expect(moduleContributions('editor', 'parts')[0]!.value).toEqual([{ name: 'cart' }])
  })

  it('drops an untrusted plugin’s contributions when the untrusted plugins are set again', async () => {
    const weather = {
      name: 'weather',
      version: '1.0.0',
      description: 'x',
      sandbox: true,
      contributes: { editor: { parts: [{ name: 'forecast' }] } }
    } as unknown as ShadeModule
    await loadModules([editor], options)
    setInstalledModuleSwitch(['editor', 'weather'], ['editor', 'weather'])
    expect(names()).toEqual([])
    setUntrustedModules([weather])
    expect(names()).toEqual(['weather'])
    setUntrustedModules([])
    expect(names()).toEqual([])
  })

  it('follows a change of the plugin set', async () => {
    setInstalledModuleSwitch(['editor', 'shop'], ['editor', 'shop'])
    expect(names()).toEqual([])
    await loadModules([editor, shop], options)
    expect(names()).toEqual(['shop'])
    await loadModules([editor], options)
    expect(names()).toEqual([])
    await loadModules([editor, shop], options)
    expect(names()).toEqual(['shop'])
    await loadModules([], options)
    expect(names()).toEqual([])
    expect(contributionIssues('editor', 'parts')).toEqual([])
  })
})

describe('plugin route index', () => {
  const options = { db: unusedDb, migrate: false, modulesDir }

  it('matches as a scan did: the first declared route wins, per plugin and method', async () => {
    const first = withRoutes('index-a', [route('GET', '/items/featured'), route('GET', '/items/:id'), route('GET', '/:anything/:id'), route('POST', '/items/:id')])
    const second = withRoutes('index-b', [route('GET', '/items/:id'), route('GET', '/items/featured')])
    const { routes } = await loadModules([first, second], options)
    expect(matchModuleRoute(routes, 'GET', 'index-a', '/items/featured')?.route.path).toBe('/items/featured')
    expect(matchModuleRoute(routes, 'GET', 'index-a', '/items/7')?.route.path).toBe('/items/:id')
    expect(matchModuleRoute(routes, 'GET', 'index-a', '/other/7')?.route.path).toBe('/:anything/:id')
    expect(matchModuleRoute(routes, 'post', 'index-a', '/items/7')?.route.path).toBe('/items/:id')
    expect(matchModuleRoute(routes, 'PUT', 'index-a', '/items/7')).toBeNull()
    expect(matchModuleRoute(routes, 'GET', 'index-b', '/items/featured')?.route.path).toBe('/items/:id')
    expect(matchModuleRoute(routes, 'GET', 'index-b', '/items/featured')?.params).toEqual({ id: 'featured' })
    expect(matchModuleRoute(routes, 'GET', 'index-b', '/other/7')).toBeNull()
    expect(matchModuleRoute(routes, 'GET', 'index-c', '/items/7')).toBeNull()
  })

  it('serves the routes of the plugins of the latest load only', async () => {
    const plugin = withRoutes('index-d', [route('GET', '/ping')])
    const loaded = await loadModules([plugin], options)
    expect(matchModuleRoute(loaded.routes, 'GET', 'index-d', '/ping')).not.toBeNull()
    const reloaded = await loadModules([], options)
    expect(matchModuleRoute(reloaded.routes, 'GET', 'index-d', '/ping')).toBeNull()
  })

  it('follows the untrusted plugins as they are replaced or removed, in the same table', async () => {
    const loaded = await loadModules([], options)
    const ping = (name: string, path: string) => ({
      name,
      version: '1.0.0',
      description: 'x',
      sandbox: true,
      server: { routes: [{ method: 'GET', path, auth: 'public', rateLimit: { limit: 10, windowMs: 60_000, key: 'ip' }, handler: async () => null }] }
    }) as unknown as ShadeModule
    setUntrustedModules([ping('index-up', '/one')])
    expect(matchModuleRoute(loaded.routes, 'GET', 'index-up', '/one')).not.toBeNull()
    setUntrustedModules([ping('index-up', '/two')])
    expect(matchModuleRoute(loaded.routes, 'GET', 'index-up', '/one')).toBeNull()
    expect(matchModuleRoute(loaded.routes, 'GET', 'index-up', '/two')).not.toBeNull()
    setUntrustedModules([])
    expect(matchModuleRoute(loaded.routes, 'GET', 'index-up', '/two')).toBeNull()
  })
})

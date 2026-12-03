import { fileURLToPath } from 'node:url'
import * as z from 'zod'
import { afterEach, describe, expect, it } from 'vitest'
import { contributionIssues, definePlugin, loadPlugins, matchPluginRoute, pluginContributions, setUntrustedPlugins } from '../../../kernel/plugins/index.ts'
import type { PluginRoute, ShadePlugin } from '../../../kernel/plugins/define.ts'
import { isAvailable, isPluginOn, pluginOf, setCatalogSwitch, setPluginRequirements, setPluginSwitch } from '../../../kernel/plugins/switch.ts'

const pluginsDir = fileURLToPath(new URL('../../testing/fixtures/plugins', import.meta.url))
const unusedDb = {} as never

afterEach(async () => {
  setUntrustedPlugins([])
  await loadPlugins([], { db: unusedDb, migrate: false, pluginsDir })
  setPluginRequirements([])
  setPluginSwitch([], [])
})

const route = (method: PluginRoute['method'], path: string): PluginRoute => ({ method, path, handler: async () => null }) as PluginRoute
const withRoutes = (name: string, routes: PluginRoute[]) => definePlugin({ name, version: '1.0.0', description: 'Routes', server: { routes } })

describe('pluginOf cache', () => {
  it('forgets an owner when the plugin set changes', () => {
    setPluginSwitch(['shop'], ['shop'])
    expect(pluginOf('shop-items')).toBe('shop')
    expect(pluginOf('shop.read')).toBe('shop')
    setPluginSwitch(['blog'], ['blog'])
    expect(pluginOf('shop-items')).toBeUndefined()
    expect(pluginOf('shop.read')).toBeUndefined()
    expect(pluginOf('blog-posts')).toBe('blog')
    setPluginSwitch(['shop', 'shop-extra'], ['shop', 'shop-extra'])
    expect(pluginOf('shop-extra-items')).toBe('shop-extra')
    setCatalogSwitch([], [])
    expect(pluginOf('shop-extra-items')).toBeUndefined()
    setCatalogSwitch(['shop'], ['shop'])
    expect(pluginOf('shop-extra-items')).toBe('shop')
    setPluginSwitch([], [])
    expect(pluginOf('shop-extra-items')).toBeUndefined()
  })

  it('reads a plugin that is switched off as that plugin, never as core, at once', () => {
    setPluginSwitch(['shop', 'blog'], ['shop', 'blog'])
    expect(isAvailable('shop.read')).toBe(true)
    expect(isAvailable('shop-items')).toBe(true)
    setPluginSwitch(['shop', 'blog'], ['blog'])
    expect(pluginOf('shop-items')).toBe('shop')
    expect(isAvailable('shop.read')).toBe(false)
    expect(isAvailable('shop-items')).toBe(false)
    expect(isAvailable('collections.shop-items.read')).toBe(false)
    setCatalogSwitch(['shop', 'blog'], ['shop', 'blog'])
    expect(isAvailable('shop-items')).toBe(true)
  })

  it('follows a change of the requirements through isAvailable', () => {
    setPluginSwitch(['shop', 'pay'], ['shop', 'pay'])
    expect(isAvailable('shop.read')).toBe(true)
    setPluginRequirements([['shop', ['pay']]])
    setPluginSwitch(['shop', 'pay'], ['shop'])
    expect(isAvailable('shop.read')).toBe(false)
    expect(isPluginOn('shop')).toBe(false)
  })
})

describe('pluginOf cache bounds', () => {
  it('answers for ids too long to remember, and for each one anew', () => {
    const long = `shop-${'x'.repeat(300)}`
    setPluginSwitch(['shop'], ['shop'])
    expect(pluginOf(long)).toBe('shop')
    setPluginSwitch(['blog'], ['blog'])
    expect(pluginOf(long)).toBeUndefined()
    expect(pluginOf(`other-${'y'.repeat(300)}`)).toBeUndefined()
  })
})

describe('pluginContributions cache', () => {
  let parses = 0
  const schema = z.array(z.object({ name: z.string() })).refine(() => {
    parses++
    return true
  })
  const editor = definePlugin({ name: 'editor', version: '1.0.0', description: 'Builds', accepts: { parts: schema } })
  const shop = definePlugin({ name: 'shop', version: '1.0.0', description: 'Sells', contributes: { editor: { parts: [{ name: 'cart' }] } } })
  const options = { db: unusedDb, migrate: false, pluginsDir }
  const names = () => pluginContributions('editor', 'parts').map(contribution => contribution.plugin)

  it('parses once per receiver and key while nothing changes', async () => {
    await loadPlugins([editor, shop], options)
    setPluginSwitch(['editor', 'shop'], ['editor', 'shop'])
    parses = 0
    for (let i = 0; i < 20; i++) {
      expect(names()).toEqual(['shop'])
      expect(contributionIssues('editor', 'parts')).toEqual([])
    }
    expect(parses).toBe(1)
  })

  it('hands every caller its own list: changing one answer changes nobody else’s', async () => {
    await loadPlugins([editor, shop], options)
    setPluginSwitch(['editor', 'shop'], ['editor', 'shop'])
    pluginContributions('editor', 'parts').length = 0
    pluginContributions('editor', 'parts')[0]!.plugin = 'changed'
    expect(names()).toEqual(['shop'])
  })

  it('drops a giver or receiver switched off at once, and brings it back when it is switched on', async () => {
    await loadPlugins([editor, shop], options)
    setPluginSwitch(['editor', 'shop'], ['editor', 'shop'])
    expect(names()).toEqual(['shop'])
    setPluginSwitch(['editor', 'shop'], ['editor'])
    expect(names()).toEqual([])
    setPluginSwitch(['editor', 'shop'], ['shop'])
    expect(names()).toEqual([])
    setCatalogSwitch(['editor', 'shop'], ['editor', 'shop'])
    expect(names()).toEqual(['shop'])
    setCatalogSwitch(['editor'], ['editor'])
    expect(names()).toEqual([])
  })

  it('drops the contributions of a plugin whose requirement went off', async () => {
    await loadPlugins([editor, shop], options)
    setPluginSwitch(['editor', 'shop', 'pay'], ['editor', 'shop'])
    expect(names()).toEqual(['shop'])
    setPluginRequirements([['shop', ['pay']]])
    expect(names()).toEqual([])
    setPluginRequirements([])
    expect(names()).toEqual(['shop'])
  })

  it('hands out values nobody can change', async () => {
    await loadPlugins([editor, shop], options)
    setPluginSwitch(['editor', 'shop'], ['editor', 'shop'])
    const [given] = pluginContributions<{ name: string }[]>('editor', 'parts')
    expect(Object.isFrozen(given!.value)).toBe(true)
    expect(Object.isFrozen(given!.value[0])).toBe(true)
    const change = () => {
      given!.value[0]!.name = 'changed'
    }
    expect(change).toThrow(TypeError)
    expect(pluginContributions('editor', 'parts')[0]!.value).toEqual([{ name: 'cart' }])
  })

  it('drops an untrusted plugin’s contributions when the untrusted plugins are set again', async () => {
    const weather = {
      name: 'weather',
      version: '1.0.0',
      description: 'x',
      sandbox: true,
      contributes: { editor: { parts: [{ name: 'forecast' }] } }
    } as unknown as ShadePlugin
    await loadPlugins([editor], options)
    setPluginSwitch(['editor', 'weather'], ['editor', 'weather'])
    expect(names()).toEqual([])
    setUntrustedPlugins([weather])
    expect(names()).toEqual(['weather'])
    setUntrustedPlugins([])
    expect(names()).toEqual([])
  })

  it('follows a change of the plugin set', async () => {
    setPluginSwitch(['editor', 'shop'], ['editor', 'shop'])
    expect(names()).toEqual([])
    await loadPlugins([editor, shop], options)
    expect(names()).toEqual(['shop'])
    await loadPlugins([editor], options)
    expect(names()).toEqual([])
    await loadPlugins([editor, shop], options)
    expect(names()).toEqual(['shop'])
    await loadPlugins([], options)
    expect(names()).toEqual([])
    expect(contributionIssues('editor', 'parts')).toEqual([])
  })
})

describe('plugin route index', () => {
  const options = { db: unusedDb, migrate: false, pluginsDir }

  it('matches as a scan did: the first declared route wins, per plugin and method', async () => {
    const first = withRoutes('index-a', [route('GET', '/items/featured'), route('GET', '/items/:id'), route('GET', '/:anything/:id'), route('POST', '/items/:id')])
    const second = withRoutes('index-b', [route('GET', '/items/:id'), route('GET', '/items/featured')])
    const { routes } = await loadPlugins([first, second], options)
    expect(matchPluginRoute(routes, 'GET', 'index-a', '/items/featured')?.route.path).toBe('/items/featured')
    expect(matchPluginRoute(routes, 'GET', 'index-a', '/items/7')?.route.path).toBe('/items/:id')
    expect(matchPluginRoute(routes, 'GET', 'index-a', '/other/7')?.route.path).toBe('/:anything/:id')
    expect(matchPluginRoute(routes, 'post', 'index-a', '/items/7')?.route.path).toBe('/items/:id')
    expect(matchPluginRoute(routes, 'PUT', 'index-a', '/items/7')).toBeNull()
    expect(matchPluginRoute(routes, 'GET', 'index-b', '/items/featured')?.route.path).toBe('/items/:id')
    expect(matchPluginRoute(routes, 'GET', 'index-b', '/items/featured')?.params).toEqual({ id: 'featured' })
    expect(matchPluginRoute(routes, 'GET', 'index-b', '/other/7')).toBeNull()
    expect(matchPluginRoute(routes, 'GET', 'index-c', '/items/7')).toBeNull()
  })

  it('serves the routes of the plugins of the latest load only', async () => {
    const plugin = withRoutes('index-d', [route('GET', '/ping')])
    const loaded = await loadPlugins([plugin], options)
    expect(matchPluginRoute(loaded.routes, 'GET', 'index-d', '/ping')).not.toBeNull()
    const reloaded = await loadPlugins([], options)
    expect(matchPluginRoute(reloaded.routes, 'GET', 'index-d', '/ping')).toBeNull()
  })

  it('follows the untrusted plugins as they are replaced or removed, in the same table', async () => {
    const loaded = await loadPlugins([], options)
    const ping = (name: string, path: string) => ({
      name,
      version: '1.0.0',
      description: 'x',
      sandbox: true,
      server: { routes: [{ method: 'GET', path, auth: 'public', rateLimit: { limit: 10, windowMs: 60_000, key: 'ip' }, handler: async () => null }] }
    }) as unknown as ShadePlugin
    setUntrustedPlugins([ping('index-up', '/one')])
    expect(matchPluginRoute(loaded.routes, 'GET', 'index-up', '/one')).not.toBeNull()
    setUntrustedPlugins([ping('index-up', '/two')])
    expect(matchPluginRoute(loaded.routes, 'GET', 'index-up', '/one')).toBeNull()
    expect(matchPluginRoute(loaded.routes, 'GET', 'index-up', '/two')).not.toBeNull()
    setUntrustedPlugins([])
    expect(matchPluginRoute(loaded.routes, 'GET', 'index-up', '/two')).toBeNull()
  })
})

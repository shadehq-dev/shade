// Every feature's manifest part, as the API loads them (decision 0004).
import '../../../exports/manifest-parts.ts'
import { afterEach, describe, expect, it } from 'vitest'
import { clearDataSources, findDataSource } from '../../../features/data/server/sources.ts'
import { definePlugin, loadPlugins } from '../../../kernel/plugins/index.ts'
import { resetPermissions } from '../../../kernel/permissions.ts'

/*
 * The `dataSources` manifest part (decision 0005; C10): a plugin's sources are registered under its name when the
 * catalog loads, forgotten when the catalog loads again, and refused when another plugin's source has the name.
 */

const unusedDb = {} as never
const source = (name: string) => ({ name, label: 'Items', parameters: [], item: [], resolve: async () => [] })
const plugin = (name: string, sources: string[]) => definePlugin({ name, version: '1.0.0', description: 'Test only', dataSources: sources.map(source) })

afterEach(() => {
  clearDataSources()
  resetPermissions()
})

describe('the dataSources manifest part', () => {
  it('registers a plugin\'s sources when it loads and forgets them when the catalog loads again', async () => {
    await loadPlugins([plugin('shelf', ['shelf.items'])], { db: unusedDb, migrate: false, pluginsDir: '.' })
    expect(findDataSource('shelf.items')?.label).toBe('Items')
    // The same catalog again is a reload, never a clash; a catalog without the plugin forgets its source.
    await loadPlugins([plugin('shelf', ['shelf.items'])], { db: unusedDb, migrate: false, pluginsDir: '.' })
    await loadPlugins([plugin('other', ['other.items'])], { db: unusedDb, migrate: false, pluginsDir: '.' })
    expect(findDataSource('shelf.items')).toBeUndefined()
    expect(findDataSource('other.items')).toBeDefined()
  })

  it('refuses a name outside the plugin\'s own namespace and a repeated name, before registering anything', async () => {
    await expect(loadPlugins([plugin('shelf', ['other.items'])], { db: unusedDb, migrate: false, pluginsDir: '.' })).rejects.toThrow(/data source/)
    await expect(loadPlugins([plugin('shelf', ['shelf.items', 'shelf.items'])], { db: unusedDb, migrate: false, pluginsDir: '.' })).rejects.toThrow(/data source/)
    expect(findDataSource('shelf.items')).toBeUndefined()
  })
})

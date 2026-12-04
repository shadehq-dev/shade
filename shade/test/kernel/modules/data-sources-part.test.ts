// Every feature's manifest part, as the API loads them (decision 0003).
import '../../../exports/manifest-parts.ts'
import { afterEach, describe, expect, it } from 'vitest'
import { clearDataSources, findDataSource } from '../../../features/data/server/sources.ts'
import { defineModule, loadModules } from '../../../kernel/modules/index.ts'
import { resetPermissions } from '../../../kernel/permissions.ts'

/*
 * The `dataSources` manifest part (decision 0008; C10): a module's sources are registered under its name when the
 * catalog loads, forgotten when the catalog loads again, and refused when another module's source has the name.
 */

const unusedDb = {} as never
const source = (name: string) => ({ name, label: 'Items', parameters: [], item: [], resolve: async () => [] })
const plugin = (name: string, sources: string[]) => defineModule({ name, version: '1.0.0', description: 'Test only', dataSources: sources.map(source) })

afterEach(() => {
  clearDataSources()
  resetPermissions()
})

describe('the dataSources manifest part', () => {
  it('registers a plugin\'s sources when it loads and forgets them when the catalog loads again', async () => {
    await loadModules([plugin('shelf', ['shelf.items'])], { db: unusedDb, migrate: false, modulesDir: '.' })
    expect(findDataSource('shelf.items')?.label).toBe('Items')
    // The same catalog again is a reload, never a clash; a catalog without the module forgets its source.
    await loadModules([plugin('shelf', ['shelf.items'])], { db: unusedDb, migrate: false, modulesDir: '.' })
    await loadModules([plugin('other', ['other.items'])], { db: unusedDb, migrate: false, modulesDir: '.' })
    expect(findDataSource('shelf.items')).toBeUndefined()
    expect(findDataSource('other.items')).toBeDefined()
  })

  it('refuses a name outside the plugin\'s own namespace and a repeated name, before registering anything', async () => {
    await expect(loadModules([plugin('shelf', ['other.items'])], { db: unusedDb, migrate: false, modulesDir: '.' })).rejects.toThrow(/data source/)
    await expect(loadModules([plugin('shelf', ['shelf.items', 'shelf.items'])], { db: unusedDb, migrate: false, modulesDir: '.' })).rejects.toThrow(/data source/)
    expect(findDataSource('shelf.items')).toBeUndefined()
  })
})

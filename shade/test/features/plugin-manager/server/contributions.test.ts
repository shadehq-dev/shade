import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import * as z from 'zod'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { contributionIssues, definePlugin, loadPlugins, pluginContributions, setUntrustedPlugins } from '../../../../kernel/plugins/index.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { SandboxPackageFile } from '../../../../features/plugin-manager/shared/untrusted.ts'
import { untrustedPluginOf } from '../../../../features/plugin-manager/server/untrusted.ts'

describe.skipIf(!TEST_DATABASE_URL)('contributions between installed plugins (decision 0009)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  afterEach(async () => {
    setUntrustedPlugins([])
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    setPluginSwitch([], [])
  })

  const editor = definePlugin({ name: 'editor', version: '1.0.0', description: 'Builds pages', accepts: { parts: z.array(z.strictObject({ name: z.string(), label: z.string() })) } })
  const shop = definePlugin({ name: 'shop', version: '1.0.0', description: 'Sells things', contributes: { editor: { parts: [{ name: 'cart', label: 'Cart' }] } } })
  const odd = definePlugin({ name: 'odd', version: '1.0.0', description: 'Gives what doesn\'t fit', contributes: { editor: { parts: [{ name: 'x' }] } } })
  const weather = () => untrustedPluginOf({
    name: 'weather',
    version: '1.0.0',
    createdAt: new Date(),
    manifest: SandboxPackageFile.parse({ format: 1, name: 'weather', version: '1.0.0', description: 'The forecast.', capabilities: {}, contributes: { editor: { parts: [{ name: 'forecast', label: 'Forecast' }] } }, code: 'export default {}' })
  }, { route: async () => new Response('{}'), hook: async () => {}, event: async () => {}, health: async () => ({ ok: true }) })

  it('hands the receiver what trusted and untrusted plugins that are on give it, and leaves out what doesn\'t fit', async () => {
    await loadPlugins([editor, shop, odd], { db: test.db, migrate: false, pluginsDir: '.' })
    setUntrustedPlugins([weather()])
    setPluginSwitch(['editor', 'shop', 'odd', 'weather'], ['editor', 'shop', 'odd', 'weather'])
    expect(pluginContributions('editor', 'parts')).toEqual([
      { plugin: 'shop', value: [{ name: 'cart', label: 'Cart' }] },
      { plugin: 'weather', value: [{ name: 'forecast', label: 'Forecast' }] }
    ])
    expect(contributionIssues('editor', 'parts')).toEqual([{ plugin: 'odd', key: 'parts', problem: expect.stringMatching(/0\.label/) }])
    // A giver that is off gives nothing; a receiver that is off gets nothing.
    setPluginSwitch(['editor', 'shop', 'odd', 'weather'], ['editor', 'weather'])
    expect(pluginContributions('editor', 'parts').map(contribution => contribution.plugin)).toEqual(['weather'])
    setPluginSwitch(['editor', 'shop', 'odd', 'weather'], ['shop', 'weather'])
    expect(pluginContributions('editor', 'parts')).toEqual([])
  })

  it('installs a giver without the receiver: a contribution is never a requirement', async () => {
    await loadPlugins([shop], { db: test.db, migrate: false, pluginsDir: '.' })
    setPluginSwitch(['shop'], ['shop'])
    expect(pluginContributions('editor', 'parts')).toEqual([])
  })
})

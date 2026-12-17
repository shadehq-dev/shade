import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import * as z from 'zod'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { contributionIssues, defineModule, loadModules, moduleContributions, setUntrustedModules } from '../../../../../kernel/modules/index.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import { SandboxPackageFile } from '../../../../../modules/packages/packages/shared/untrusted.ts'
import { untrustedModuleOf } from '../../../../../modules/packages/packages/server/untrusted.ts'

describe('contributions between installed plugins (decision 0012)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  afterEach(async () => {
    setUntrustedModules([])
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
    setInstalledModuleSwitch([], [])
  })

  const editor = defineModule({ name: 'editor', version: '1.0.0', description: 'Builds pages', accepts: { parts: z.array(z.strictObject({ name: z.string(), label: z.string() })) } })
  const shop = defineModule({ name: 'shop', version: '1.0.0', description: 'Sells things', contributes: { editor: { parts: [{ name: 'cart', label: 'Cart' }] } } })
  const odd = defineModule({ name: 'odd', version: '1.0.0', description: 'Gives what doesn\'t fit', contributes: { editor: { parts: [{ name: 'x' }] } } })
  const weather = () => untrustedModuleOf({
    name: 'weather',
    version: '1.0.0',
    createdAt: new Date(),
    manifest: SandboxPackageFile.parse({ format: 1, formatVersion: 2, name: 'weather', version: '1.0.0', description: 'The forecast.', capabilities: {}, contributes: { editor: { parts: [{ name: 'forecast', label: 'Forecast' }] } }, code: 'export default {}' })
  }, { route: async () => new Response('{}'), event: async () => {}, health: async () => ({ ok: true }), schedule: async () => {} })

  it('hands the receiver what trusted and untrusted plugins that are on give it, and leaves out what doesn\'t fit', async () => {
    await loadModules([editor, shop, odd], { db: test.db, migrate: false, modulesDir: '.' })
    setUntrustedModules([weather()])
    setInstalledModuleSwitch(['editor', 'shop', 'odd', 'weather'], ['editor', 'shop', 'odd', 'weather'])
    expect(moduleContributions('editor', 'parts')).toEqual([
      { plugin: 'shop', value: [{ name: 'cart', label: 'Cart' }] },
      { plugin: 'weather', value: [{ name: 'forecast', label: 'Forecast' }] }
    ])
    expect(contributionIssues('editor', 'parts')).toEqual([{ plugin: 'odd', key: 'parts', problem: expect.stringMatching(/0\.label/) }])
    // A giver that is off gives nothing; a receiver that is off gets nothing.
    setInstalledModuleSwitch(['editor', 'shop', 'odd', 'weather'], ['editor', 'weather'])
    expect(moduleContributions('editor', 'parts').map(contribution => contribution.plugin)).toEqual(['weather'])
    setInstalledModuleSwitch(['editor', 'shop', 'odd', 'weather'], ['shop', 'weather'])
    expect(moduleContributions('editor', 'parts')).toEqual([])
  })

  it('installs a giver without the receiver: a contribution is never a requirement', async () => {
    await loadModules([shop], { db: test.db, migrate: false, modulesDir: '.' })
    setInstalledModuleSwitch(['shop'], ['shop'])
    expect(moduleContributions('editor', 'parts')).toEqual([])
  })
})

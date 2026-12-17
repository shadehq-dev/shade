// Every feature's manifest part, as the API loads them (decision 0003).
import '../../../../../exports/manifest-parts.ts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import { setInstalledModuleSwitch, setUntrustedModules } from '../../../../../kernel/modules/index.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { refreshInstalledModuleSwitch } from '../../../../../modules/packages/packages/server/modules.ts'
import { setModuleEnabled } from '../../../../../modules/packages/packages/server/turn-off.ts'
import { installSandboxPackage, listUntrustedModuleRows, sandboxCall, untrustedModuleOf, updateUntrustedModuleSettings } from '../../../../../modules/packages/packages/server/untrusted.ts'
import { listUntrustedModulePages, saveUntrustedModulePage } from '../../../../../modules/packages/packages/server/module-pages.ts'
import { testActor, testContext } from '../../../../testing/context.ts'
import { pagesProbe } from '../../../../testing/fixtures/modules/pages-probe/package.ts'

/*
 * The `pages-probe` fixture (decision 0002 point 2): an untrusted module's admin page, from its sandbox package to what
 * its code reads. The sandbox itself is stood in for: what the page saved is read through the bridge's `kv.get`.
 */

const noSandbox = { route: async () => new Response('{}'), event: async () => {}, health: async () => ({ ok: true }), schedule: async () => {} }

describe('pages-probe: an untrusted plugin\'s admin page', () => {
  let test: TestDatabase
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    setUntrustedModules([])
    setInstalledModuleSwitch([], [])
    resetPermissions()
    await test.drop()
  })
  const admin = (): ServiceContext => testContext(test.db, { actor: testActor('admin'), vault })

  it('saves what an editor sets on its page into the plugin\'s own kv, where its code reads it', async () => {
    await updateUntrustedModuleSettings(admin(), { allowUntrusted: true })
    await installSandboxPackage(admin(), { file: pagesProbe, confirm: 'pages-probe' })
    setUntrustedModules((await listUntrustedModuleRows(test)).map(row => untrustedModuleOf(row, noSandbox)))
    await setModuleEnabled(admin(), 'pages-probe', { enabled: true })
    await refreshInstalledModuleSwitch(test)
    expect(await listUntrustedModulePages(admin())).toEqual([{ plugin: 'pages-probe', slug: 'banner', title: { en: 'Notice banner', nl: 'Mededelingsbalk' }, icon: 'i-lucide-megaphone' }])
    await saveUntrustedModulePage(admin(), 'pages-probe', 'banner', { values: { text: 'Gesloten op 25 december', colour: 'red' } })
    expect(await sandboxCall({ db: test.db } as never, 'pages-probe', 'kv.get', { key: 'admin:banner' })).toEqual({ text: 'Gesloten op 25 december', colour: 'red' })
  })
})

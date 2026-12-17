// Every feature's manifest part, as the API loads them (decision 0003).
import '../../../../../exports/manifest-parts.ts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import { defineModule, loadModules, setInstalledModuleSwitch, setUntrustedModules } from '../../../../../kernel/modules/index.ts'
import { keyFingerprint } from '../../../../../kernel/modules/signing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { listInstalledModules } from '../../../../../modules/packages/packages/server/modules.ts'
import { generateModuleKeys, signModuleFile } from '../../../../../modules/packages/packages/server/signatures.ts'
import { instanceTrust, moduleTrustView } from '../../../../../modules/packages/packages/server/trust-info.ts'
import { installSandboxPackage, listUntrustedModuleRows, untrustedModuleOf, updateUntrustedModuleSettings } from '../../../../../modules/packages/packages/server/untrusted.ts'
import { testContext } from '../../../../testing/context.ts'

/*
 * Trust made visible (decision 0011; module platform design §5 items 1 and 2): the instance's trust card and each
 * module's badge, from what SHADE worked out and the operator's configuration, never from a module.
 */

const shop = defineModule({ name: 'shop', version: '1.0.0', description: 'Sells things.' })

const sandboxPackage = {
  format: 1,
  formatVersion: 2,
  name: 'weather',
  version: '1.0.0',
  description: 'Shows the forecast.',
  capabilities: {},
  routes: [],
  code: 'export default { fetch() { return new Response("{}") } }'
}

const noSandbox = { route: async () => new Response('{}', { headers: { 'content-type': 'application/json' } }), event: async () => {}, health: async () => ({ ok: true }), schedule: async () => {} }

describe('trust on the Modules page (decision 0011)', () => {
  let test: TestDatabase
  const keys = generateModuleKeys()
  const trustedModuleKeys = [{ name: 'rg-digital', publicKey: keys.publicKey }]
  const config = { trustedModuleKeys, moduleApprovals: false, devModules: [] as string[] }

  const as = (role: 'admin' | 'editor' | null = 'admin'): ServiceContext => testContext(test.db, {
    actor: role ? { id: SYSTEM_ACTOR_ID, role, name: 'CLI' } : null,
    trustedModuleKeys
  })

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadModules([shop], { db: test.db, migrate: false, modulesDir: '.' })
    // A sandbox package signed by a key the instance trusts installs while untrusted modules are off; it stays
    // untrusted (decision 0011 point 7).
    await installSandboxPackage(as(), { file: signModuleFile(sandboxPackage, keys.privateKeyPem, 'rg-digital'), confirm: 'weather' })
    setUntrustedModules((await listUntrustedModuleRows(test)).map(row => untrustedModuleOf(row, noSandbox)))
  })
  afterAll(async () => {
    setUntrustedModules([])
    setInstalledModuleSwitch([], [])
    resetPermissions()
    await test.drop()
  })

  it('shows the instance’s trust: its keys by name and fingerprint, approvals, untrusted plugins allowed, and how many of each kind run', async () => {
    const info = await instanceTrust(as(), config)
    expect(info).toEqual({
      keys: [{ name: 'rg-digital', fingerprint: keyFingerprint(keys.publicKey) }],
      approvalsOn: false,
      approved: [],
      untrustedAllowed: false,
      development: false,
      counts: { trusted: 1, untrusted: 1 }
    })
    // A fingerprint names the key; the key itself is never sent.
    expect(JSON.stringify(info)).not.toContain(keys.publicKey)
    expect(info.keys[0]!.fingerprint).toMatch(/^[0-9a-f]{8}$/)

    await updateUntrustedModuleSettings(as(), { allowUntrusted: true })
    expect(await instanceTrust(as(), config)).toMatchObject({ untrustedAllowed: true })
    await updateUntrustedModuleSettings(as(), { allowUntrusted: false })
    expect(await instanceTrust(as(), { ...config, trustedModuleKeys: [], devModules: ['/work/shade-plugin-shop'] })).toMatchObject({ keys: [], development: true })

    // `packages.read`: admins only.
    await expect(instanceTrust(as('editor'), config)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(instanceTrust(as(null), config)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('gives each plugin its trust badge from what SHADE worked out at start, never from the plugin', async () => {
    const byName = async (trust: Parameters<typeof listInstalledModules>[1]) => Object.fromEntries((await listInstalledModules(as(), trust)).map(plugin => [plugin.name, plugin.trust]))
    expect(await byName({ shop: { level: 'trusted', by: 'signature', key: 'rg-digital' } })).toEqual({
      shop: { level: 'trusted', by: 'signature', signedBy: 'rg-digital' },
      // Who signed the sandbox package, as checked at install; untrusted all the same.
      weather: { level: 'untrusted', by: 'sandbox', signedBy: 'rg-digital' }
    })
    // A development folder's badge doesn't show its path.
    expect((await byName({ shop: { level: 'trusted', by: 'development', folder: '/work/shade-plugin-shop' } })).shop).toEqual({ level: 'trusted', by: 'development' })
    // A release key of the image (decision 0019 point 6.1): the badge says official, with the release key's id.
    expect(moduleTrustView(shop, { shop: { level: 'trusted', by: 'official', key: 'main' } })).toEqual({ level: 'trusted', by: 'official', key: 'main' })
    // A sandbox package is untrusted whatever else is said about it; a module SHADE worked out nothing for has no badge.
    expect(await byName({ weather: { level: 'trusted', by: 'signature', key: 'rg-digital' } })).toEqual({
      shop: null,
      weather: { level: 'untrusted', by: 'sandbox', signedBy: 'rg-digital' }
    })
    // An approval shows who approved it, by name, when, and the hash; an approver whose account is gone, no name.
    const approval = { shop: { level: 'trusted', by: 'approval', approvalId: 'a1', hash: 'ab'.repeat(32), approvedBy: 'u1', approvedAt: '2026-10-21T10:00:00.000Z' } } as const
    expect(moduleTrustView(shop, approval, new Map([['u1', 'Ann']])))
      .toEqual({ level: 'trusted', by: 'approval', approvedBy: 'Ann', approvedAt: '2026-10-21T10:00:00.000Z', hash: 'ab'.repeat(32) })
    expect(moduleTrustView(shop, approval)).toMatchObject({ approvedBy: null })
    // A name like an object's own property is no trust (a plain object's lookup would find Object's).
    expect(moduleTrustView(defineModule({ name: 'constructor', version: '1.0.0', description: 'x' }), {})).toBeNull()
  })
})

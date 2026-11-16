// Every feature's manifest part, as the API loads them (decision 0004).
import '../../../../exports/manifest-parts.ts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { resetPermissions } from '../../../../kernel/permissions.ts'
import { definePlugin, loadPlugins, setPluginSwitch, setUntrustedPlugins } from '../../../../kernel/plugins/index.ts'
import { keyFingerprint } from '../../../../kernel/plugins/signing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { listPlugins } from '../../../../features/plugin-manager/server/plugins.ts'
import { generatePluginKeys, signPluginFile } from '../../../../features/plugin-manager/server/signatures.ts'
import { instanceTrust, pluginTrustView } from '../../../../features/plugin-manager/server/trust-info.ts'
import { installSandboxPackage, listUntrustedPluginRows, untrustedPluginOf, updateUntrustedPluginSettings } from '../../../../features/plugin-manager/server/untrusted.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * Trust made visible (decision 0007; plugin platform design §5 items 1 and 2): the instance's trust card and each
 * plugin's badge, from what SHADE worked out and the operator's configuration, never from a plugin.
 */

const shop = definePlugin({ name: 'shop', version: '1.0.0', description: 'Sells things.' })

const sandboxPackage = {
  format: 1,
  name: 'weather',
  version: '1.0.0',
  description: 'Shows the forecast.',
  capabilities: {},
  routes: [],
  hooks: [],
  code: 'export default { fetch() { return new Response("{}") } }'
}

const noSandbox = { route: async () => new Response('{}', { headers: { 'content-type': 'application/json' } }), hook: async () => {}, event: async () => {}, health: async () => ({ ok: true }) }

describe.skipIf(!TEST_DATABASE_URL)('trust on the Plugins page (decision 0007)', () => {
  let test: TestDatabase
  const keys = generatePluginKeys()
  const trustedPluginKeys = [{ name: 'rg-digital', publicKey: keys.publicKey }]
  const config = { trustedPluginKeys, pluginApprovals: false, devPlugins: [] as string[] }

  const as = (role: 'admin' | 'editor' | null = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: role ? { id: SYSTEM_ACTOR_ID, role, name: 'CLI' } : null,
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    trustedPluginKeys
  })

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadPlugins([shop], { db: test.db, migrate: false, pluginsDir: '.' })
    // A sandbox package signed by a key the instance trusts installs while untrusted plugins are off; it stays
    // untrusted (decision 0007 point 7).
    await installSandboxPackage(as(), { file: signPluginFile(sandboxPackage, keys.privateKeyPem, 'rg-digital'), confirm: 'weather' })
    setUntrustedPlugins((await listUntrustedPluginRows(test.db)).map(row => untrustedPluginOf(row, noSandbox)))
  })
  afterAll(async () => {
    setUntrustedPlugins([])
    setPluginSwitch([], [])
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

    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
    expect(await instanceTrust(as(), config)).toMatchObject({ untrustedAllowed: true })
    await updateUntrustedPluginSettings(as(), { allowUntrusted: false })
    expect(await instanceTrust(as(), { ...config, trustedPluginKeys: [], devPlugins: ['/work/shade-plugin-shop'] })).toMatchObject({ keys: [], development: true })

    // `plugins.read`: admins only.
    await expect(instanceTrust(as('editor'), config)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(instanceTrust(as(null), config)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('gives each plugin its trust badge from what SHADE worked out at start, never from the plugin', async () => {
    const byName = async (trust: Parameters<typeof listPlugins>[1]) => Object.fromEntries((await listPlugins(as(), trust)).map(plugin => [plugin.name, plugin.trust]))
    expect(await byName({ shop: { level: 'trusted', by: 'signature', key: 'rg-digital' } })).toEqual({
      shop: { level: 'trusted', by: 'signature', signedBy: 'rg-digital' },
      // Who signed the sandbox package, as checked at install; untrusted all the same.
      weather: { level: 'untrusted', by: 'sandbox', signedBy: 'rg-digital' }
    })
    // A development folder's badge doesn't show its path.
    expect((await byName({ shop: { level: 'trusted', by: 'development', folder: '/work/shade-plugin-shop' } })).shop).toEqual({ level: 'trusted', by: 'development' })
    // A sandbox package is untrusted whatever else is said about it; a plugin SHADE worked out nothing for has no badge.
    expect(await byName({ weather: { level: 'trusted', by: 'signature', key: 'rg-digital' } })).toEqual({
      shop: null,
      weather: { level: 'untrusted', by: 'sandbox', signedBy: 'rg-digital' }
    })
    // An approval shows who approved it, by name, when, and the hash; an approver whose account is gone, no name.
    const approval = { shop: { level: 'trusted', by: 'approval', approvalId: 'a1', hash: 'ab'.repeat(32), approvedBy: 'u1', approvedAt: '2026-10-21T10:00:00.000Z' } } as const
    expect(pluginTrustView(shop, approval, new Map([['u1', 'Ann']])))
      .toEqual({ level: 'trusted', by: 'approval', approvedBy: 'Ann', approvedAt: '2026-10-21T10:00:00.000Z', hash: 'ab'.repeat(32) })
    expect(pluginTrustView(shop, approval)).toMatchObject({ approvedBy: null })
    // A name like an object's own property is no trust (a plain object's lookup would find Object's).
    expect(pluginTrustView(definePlugin({ name: 'constructor', version: '1.0.0', description: 'x' }), {})).toBeNull()
  })
})

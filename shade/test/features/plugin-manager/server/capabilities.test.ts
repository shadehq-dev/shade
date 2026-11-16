// Every feature's manifest part, and with them the capabilities' definitions (decision 0008).
import '../../../../exports/manifest-parts.ts'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { forPlugin, type ServiceContext } from '../../../../kernel/context.ts'
import { refusedPlugin } from '../../../../kernel/errors.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { requireCapability } from '../../../../kernel/plugins/capabilities/index.ts'
import { definePlugin, loadPlugins, setUntrustedPlugins } from '../../../../kernel/plugins/index.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { capabilityActive, capabilityStates, hasCapability, setOptionalCapability } from '../../../../features/plugin-manager/server/capabilities.ts'
import { updateEmailSettings } from '../../../../features/email/server/email.ts'
import { updateUserAccountSettings } from '../../../../features/users/server/users.ts'
import { refreshPluginSwitch } from '../../../../features/plugin-manager/server/plugins.ts'
import { setPluginEnabled } from '../../../../features/plugin-manager/server/turn-off.ts'
import { checkSandboxPackage, installSandboxPackage, listUntrustedPluginRows, sandboxCall, untrustedPluginOf, updateUntrustedPluginSettings } from '../../../../features/plugin-manager/server/untrusted.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * Capability states and refusals at run time (decision 0008; plugin platform design §3.5, §8).
 */

const noSandbox = { route: async () => new Response('{}', { headers: { 'content-type': 'application/json' } }), hook: async () => {}, event: async () => {}, health: async () => ({ ok: true }) }
const kv = { data: { purpose: 'Its cached cards', personal: 'none' } }

/** readme-cards as a sandbox package: public SVG routes, its kv, and its presence process for trusted plugins only. */
const readmeCards = (capabilities: Record<string, unknown>, changes: Record<string, unknown> = {}) => ({
  format: 1,
  name: 'readme-cards',
  version: '1.0.0',
  description: 'Cards for a README.',
  capabilities,
  routes: [{ method: 'GET', path: '/card', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000 } }],
  code: 'export default { fetch() { return new Response("{}") } }',
  ...changes
})

describe.skipIf(!TEST_DATABASE_URL)('capability states (decision 0008)', () => {
  let test: TestDatabase
  const vault = createVault('capabilities-test-secret-0123456789')
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    setUntrustedPlugins([])
    await test.drop()
  })
  beforeEach(async () => {
    setUntrustedPlugins([])
    for (const table of [tables.untrustedPlugins, tables.plugins, tables.pluginCapabilities, tables.pluginRefusals]) await test.db.delete(table)
    await updateUntrustedPluginSettings(as(), { allowUntrusted: true })
  })

  const as = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    vault
  })
  const bridge = () => ({ db: test.db, vault, hooks: noopHooks }) as never

  /** As the runtime does after an install, with the plugins switched on: the bridge answers only a plugin that is on. */
  async function reload() {
    const rows = await listUntrustedPluginRows(test.db)
    for (const row of rows) await test.db.insert(tables.plugins).values({ name: row.name, enabled: true, settings: {} }).onConflictDoUpdate({ target: tables.plugins.name, set: { enabled: true } })
    setUntrustedPlugins(rows.map(row => untrustedPluginOf(row, noSandbox)))
  }

  it('refuses what a skipped capability gives, with the reason, counted for the plugin', async () => {
    // Reading content is optional for it: left off at install, the bridge refuses it, and says why.
    await installSandboxPackage(as(), { file: readmeCards({ http: {}, kv, content: { need: 'optional' } }), confirm: 'readme-cards' })
    await reload()
    await expect(sandboxCall(bridge(), 'readme-cards', 'content.entries', { collection: 'forms' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'The readme-cards plugin does not have the content capability (skipped: switched off by an admin)'
    })
    // What it was never given is refused the same way.
    await expect(sandboxCall(bridge(), 'readme-cards', 'email.admins', { subject: 'Hi', text: 'Hello' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'The readme-cards plugin does not have the email capability (not declared)'
    })
    // Counted for the plugin (decision 0008 point 8), never for an account.
    const [counted] = await test.db.select().from(tables.pluginRefusals).where(eq(tables.pluginRefusals.plugin, 'readme-cards'))
    expect(counted).toMatchObject({ count: 2, lastAction: 'capability.email' })
    // Its kv, which it declares, works.
    await sandboxCall(bridge(), 'readme-cards', 'kv.set', { key: 'stars', value: 12 })
    expect(await sandboxCall(bridge(), 'readme-cards', 'kv.get', { key: 'stars' })).toBe(12)

    // A trusted plugin's providers ask the same (email, payments): its context is refused, core's own passes.
    const mailer = definePlugin({ name: 'mailer', version: '1.0.0', description: 'Sends email when it may', capabilities: { email: { need: 'optional' } } })
    await loadPlugins([mailer], { db: test.db, migrate: false, pluginsDir: '.' })
    const pluginContext = forPlugin(as(), 'mailer')
    const refused = await requireCapability(pluginContext, 'email').catch((error: unknown) => error)
    expect(refused).toMatchObject({ code: 'FORBIDDEN', message: 'The mailer plugin does not have the email capability (skipped: switched off by an admin)' })
    // A refusal that names the plugin: the API's error handler and recordError count it for the plugin.
    expect(refusedPlugin(refused)).toBe('mailer')
    await expect(requireCapability(pluginContext, 'email')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(requireCapability(pluginContext, 'payments')).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringContaining('(not declared)') })
    expect(await hasCapability(pluginContext, 'email')).toBe(false)
    // Core's own context is no plugin's: nothing to refuse.
    await expect(requireCapability(as(), 'email')).resolves.not.toBeUndefined()
    // A context a plugin made up names no plugin core knows of: `ctx.plugin` is never read.
    await expect(requireCapability({ ...pluginContext, plugin: 'other' }, 'email')).resolves.not.toBeUndefined()
    await setOptionalCapability(as(), 'mailer', 'email', { on: true })
    await expect(requireCapability(pluginContext, 'email')).resolves.not.toBeUndefined()
    expect(await hasCapability(pluginContext, 'email')).toBe(true)
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
  })

  it('switches an optional capability on without asking again when nothing widens', async () => {
    const file = readmeCards({ http: {}, kv, content: { need: 'optional' } })
    await installSandboxPackage(as(), { file, confirm: 'readme-cards' })
    // As the runtime does after an install: the untrusted plugins load again.
    await reload()
    expect((await capabilityStates(as(), 'readme-cards')).capabilities.map(item => [item.name, item.state, item.reason])).toEqual([
      ['http', 'active', null],
      ['kv', 'active', null],
      ['content', 'skipped', 'admin']
    ])
    // Only admins switch, only optional capabilities, only those the plugin declares.
    await expect(setOptionalCapability(as('editor'), 'readme-cards', 'content', { on: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(setOptionalCapability(as(), 'readme-cards', 'kv', { on: false })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(setOptionalCapability(as(), 'readme-cards', 'email', { on: true })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(setOptionalCapability(as(), 'readme-cards', 'telepathy', { on: true })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(setOptionalCapability(as(), 'nobody', 'content', { on: true })).rejects.toMatchObject({ code: 'NOT_FOUND' })

    // On: nothing more to agree to, audited, and what it gives works.
    expect(await setOptionalCapability(as(), 'readme-cards', 'content', { on: true })).toMatchObject({ name: 'content', state: 'active', reason: null })
    expect(await capabilityActive(test.db, 'readme-cards', 'content')).toBe(true)
    // Past the capability: a read model nobody serves is not there.
    await expect(sandboxCall(bridge(), 'readme-cards', 'content.read', { path: '/nobody/cards' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const [audited] = await test.db.select().from(tables.auditLog).where(and(eq(tables.auditLog.action, 'plugins.capability'), eq(tables.auditLog.targetId, 'readme-cards')))
    expect(audited).toMatchObject({ targetId: 'readme-cards', summary: 'Switched on the content capability of the readme-cards plugin', meta: { capability: 'content', on: true } })
    // The same version again asks nothing, and keeps it on; an update that widens it asks again.
    expect(await checkSandboxPackage(as(), { ...file, version: '1.0.1' })).toMatchObject({ asksForMore: false, consent: { capabilities: expect.arrayContaining([expect.objectContaining({ name: 'content', on: true, asksAgain: false })]) } })
    await installSandboxPackage(as(), { file: { ...file, version: '1.0.1' }, confirm: 'readme-cards' })
    expect(await capabilityActive(test.db, 'readme-cards', 'content')).toBe(true)
    const wider = readmeCards({ http: {}, kv: { ...kv, maxKeys: 50_000 }, content: { need: 'optional' } }, { version: '1.1.0' })
    expect((await checkSandboxPackage(as(), wider)).consent.capabilities.find(item => item.name === 'kv')).toMatchObject({ asksAgain: true, more: ['maxKeys 10000 → 50000'] })
    // Off again: refused again.
    await setOptionalCapability(as(), 'readme-cards', 'content', { on: false })
    await expect(sandboxCall(bridge(), 'readme-cards', 'content.entries', { collection: 'forms' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('keeps a plugin that requires users off, and one that may have them inactive, until user accounts are on (plugin platform design §3.4)', async () => {
    const members = definePlugin({ name: 'members', version: '1.0.0', description: 'Needs accounts', capabilities: { users: {} } })
    const guests = definePlugin({ name: 'guests', version: '1.0.0', description: 'Works without accounts', capabilities: { users: { need: 'optional' } } })
    // Both load while accounts are off.
    await loadPlugins([members, guests], { db: test.db, migrate: false, pluginsDir: '.' })
    await refreshPluginSwitch(test.db)
    // Required: it cannot be switched on, with the reason, and what users gives is refused meanwhile.
    await expect(setPluginEnabled(as(), 'members', { enabled: true })).rejects.toMatchObject({ code: 'CONFLICT', message: 'members requires the users capability, which needs setting up first: switch user accounts on' })
    expect((await capabilityStates(as(), 'members')).capabilities).toMatchObject([{ name: 'users', need: 'required', state: 'skipped', reason: 'unavailable', needsSetup: true }])
    await expect(requireCapability(forPlugin(as(), 'members'), 'users')).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The members plugin does not have the users capability (skipped: user accounts are off)' })
    // Optional: the plugin switches on and works, the capability inactive, and it cannot be switched on yet.
    expect(await setPluginEnabled(as(), 'guests', { enabled: true })).toMatchObject({ enabled: true })
    expect((await capabilityStates(as(), 'guests')).capabilities).toMatchObject([{ name: 'users', need: 'optional', state: 'skipped', needsSetup: true }])
    expect(await hasCapability(forPlugin(as(), 'guests'), 'users')).toBe(false)
    await expect(setOptionalCapability(as(), 'guests', 'users', { on: true })).rejects.toMatchObject({ code: 'VALIDATION', message: 'guests requires the users capability, which needs setting up first: switch user accounts on' })

    // Accounts on (they need email first): the required one works, the optional one can be switched on.
    await updateEmailSettings(as(), { driver: 'smtp', fromName: 'Test', fromAddress: 'site@example.test', smtp: { host: 'smtp.example.test', port: 587, secure: false, username: '' } })
    await updateUserAccountSettings(as(), { enabled: true })
    expect(await setPluginEnabled(as(), 'members', { enabled: true })).toMatchObject({ enabled: true })
    expect((await capabilityStates(as(), 'members')).capabilities).toMatchObject([{ name: 'users', state: 'active', needsSetup: false }])
    await expect(requireCapability(forPlugin(as(), 'members'), 'users')).resolves.not.toBeUndefined()
    await setOptionalCapability(as(), 'guests', 'users', { on: true })
    expect(await hasCapability(forPlugin(as(), 'guests'), 'users')).toBe(true)
    // While a plugin that is on requires them, accounts stay on; an optional one doesn't hold them.
    await expect(updateUserAccountSettings(as(), { enabled: false })).rejects.toMatchObject({ code: 'CONFLICT', message: 'User accounts are still needed by a plugin with user roles or routes: switch it off first' })
    await setPluginEnabled(as(), 'members', { enabled: false })
    await updateUserAccountSettings(as(), { enabled: false })
    expect(await hasCapability(forPlugin(as(), 'guests'), 'users')).toBe(false)
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
  })

  it('judges a trusted plugin by the declaration of the version that runs, not by an update waiting for a restart', async () => {
    const mailer = definePlugin({ name: 'mailer', version: '1.0.0', description: 'Sends email', capabilities: { email: {} } })
    await loadPlugins([mailer], { db: test.db, migrate: false, pluginsDir: '.' })
    // Its update, installed and waiting for a restart, declares http instead of email.
    await test.db.insert(tables.pluginPackages).values({ name: 'mailer', version: '2.0.0', package: { capabilities: { http: { need: 'required', params: {}, lines: ['GET /hello (public)'] } } }, signedBy: 'rg-digital' })
    try {
      const running = forPlugin(as(), 'mailer')
      await expect(requireCapability(running, 'email')).resolves.not.toBeUndefined()
      await expect(requireCapability(running, 'http')).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The mailer plugin does not have the http capability (not declared)' })
      // The Plugins page and its switches show the version that was agreed to last: the one waiting.
      expect((await capabilityStates(as(), 'mailer')).capabilities.map(item => item.name)).toEqual(['http'])
    } finally {
      await test.db.delete(tables.pluginPackages)
      await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    }
  })

  it('installs readme-cards untrusted with its process capability skipped, and its routes working', async () => {
    const presence = { need: 'optional', processes: { presence: { mode: 'singleton' } } }
    const consent = await checkSandboxPackage(as(), readmeCards({ http: {}, kv, process: presence }))
    expect(consent.consent.refused).toEqual([])
    expect(consent.consent.capabilities.find(item => item.name === 'process')).toMatchObject({ need: 'optional', skipped: 'trust', on: false })
    await installSandboxPackage(as(), { file: readmeCards({ http: {}, kv, process: presence }), confirm: 'readme-cards', accepted: { process: { on: true } } })
    // Skipped for its trust, whatever the admin switched: shown as skipped, with the reason.
    expect((await capabilityStates(as(), 'readme-cards')).capabilities.find(item => item.name === 'process')).toMatchObject({ state: 'skipped', reason: 'trust' })
    await expect(setOptionalCapability(as(), 'readme-cards', 'process', { on: true })).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringContaining('readme-cards requires the process capability, which needs a trusted plugin') })
    // Its routes work: in the catalog, the http capability active.
    await reload()
    const [row] = await listUntrustedPluginRows(test.db)
    expect(untrustedPluginOf(row!, noSandbox).server?.routes.map(route => `${route.method} ${route.path}`)).toEqual(['GET /card'])
    expect(await capabilityActive(test.db, 'readme-cards', 'http')).toBe(true)
    // Required, the process capability refuses the install, in one sentence.
    await expect(checkSandboxPackage(as(), readmeCards({ http: {}, kv, process: { processes: { presence: { mode: 'singleton' } } } }))).rejects.toMatchObject({
      code: 'VALIDATION',
      message: 'readme-cards requires the process capability, which needs a trusted plugin'
    })
    // A route needs the http capability declared.
    await expect(checkSandboxPackage(as(), readmeCards({ kv }))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'capabilities', message: 'its manifest needs the http capability for GET /card (public): add capabilities.http' }] })
  })
})

// Every feature's manifest part, and with them the capabilities' definitions (decision 0011).
import '../../../../../exports/manifest-parts.ts'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { forModule, type ServiceContext } from '../../../../../kernel/context.ts'
import { refusedModule } from '../../../../../kernel/errors.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { requireCapability } from '../../../../../kernel/modules/capabilities/index.ts'
import { defineModule, loadModules, setUntrustedModules } from '../../../../../kernel/modules/index.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { capabilityActive, capabilityStates, hasCapability, setOptionalCapability } from '../../../../../modules/packages/packages/server/capabilities.ts'
import { updateEmailSettings } from '../../../../../modules/email/email/server/email.ts'
import { updateAccountSettings } from '../../../../../modules/accounts/accounts/server/accounts.ts'
import { refreshInstalledModuleSwitch } from '../../../../../modules/packages/packages/server/modules.ts'
import { setModuleEnabled } from '../../../../../modules/packages/packages/server/turn-off.ts'
import { checkSandboxPackage, installSandboxPackage, listUntrustedModuleRows, sandboxCall, untrustedModuleOf, updateUntrustedModuleSettings } from '../../../../../modules/packages/packages/server/untrusted.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

/*
 * Capability states and refusals at run time (decision 0011; module platform design §3.5, §8).
 */

const noSandbox = { route: async () => new Response('{}', { headers: { 'content-type': 'application/json' } }), event: async () => {}, health: async () => ({ ok: true }), schedule: async () => {} }
const kv = { data: { purpose: 'Its cached cards', personal: 'none' } }

/** readme-cards as a sandbox package: public SVG routes, its kv, and its presence process for trusted modules only. */
const readmeCards = (capabilities: Record<string, unknown>, changes: Record<string, unknown> = {}) => ({
  format: 1,
  formatVersion: 2,
  name: 'readme-cards',
  version: '1.0.0',
  description: 'Cards for a README.',
  capabilities,
  routes: [{ method: 'GET', path: '/card', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000 } }],
  code: 'export default { fetch() { return new Response("{}") } }',
  ...changes
})

describe('capability states (decision 0011)', () => {
  let test: TestDatabase
  const vault = createVault('capabilities-test-secret-0123456789')
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    setUntrustedModules([])
    await test.drop()
  })
  beforeEach(async () => {
    setUntrustedModules([])
    for (const table of [tables.untrustedModules, tables.modules, tables.moduleCapabilities, tables.moduleRefusals]) await test.owner.delete(table)
    await updateUntrustedModuleSettings(as(), { allowUntrusted: true })
  })

  const as = (role: 'admin' | 'editor' = 'admin'): ServiceContext => testContext(test.db, { actor: testActor(role), vault })
  const bridge = () => ({ db: test.db, vault }) as never

  /** As the runtime does after an install, with the modules switched on: the bridge answers only a module that is on. */
  async function reload() {
    const rows = await listUntrustedModuleRows(test)
    for (const row of rows) await test.owner.insert(tables.modules).values({ name: row.name, enabled: true, settings: {} }).onConflictDoUpdate({ target: tables.modules.name, set: { enabled: true } })
    setUntrustedModules(rows.map(row => untrustedModuleOf(row, noSandbox)))
  }

  it('refuses what a skipped capability gives, with the reason, counted for the module', async () => {
    // Reading content is optional for it: left off at install, the bridge refuses it, and says why.
    await installSandboxPackage(as(), { file: readmeCards({ http: {}, kv, content: { need: 'optional' } }), confirm: 'readme-cards' })
    await reload()
    await expect(sandboxCall(bridge(), 'readme-cards', 'content.entries', { collection: 'forms' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'The readme-cards module does not have the content capability (skipped: switched off by an admin)'
    })
    // What it was never given is refused the same way.
    await expect(sandboxCall(bridge(), 'readme-cards', 'email.admins', { subject: 'Hi', text: 'Hello' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'The readme-cards module does not have the email capability (not declared)'
    })
    // Counted for the module (decision 0011 point 18), never for an account.
    const [counted] = await test.owner.select().from(tables.moduleRefusals).where(eq(tables.moduleRefusals.module, 'readme-cards'))
    expect(counted).toMatchObject({ count: 2, lastAction: 'capability.email' })
    // Its kv, which it declares, works.
    await sandboxCall(bridge(), 'readme-cards', 'kv.set', { key: 'stars', value: 12 })
    expect(await sandboxCall(bridge(), 'readme-cards', 'kv.get', { key: 'stars' })).toBe(12)

    // A trusted module's providers ask the same (email, payments): its context is refused, core's own passes.
    const mailer = defineModule({ name: 'mailer', version: '1.0.0', description: 'Sends email when it may', capabilities: { email: { need: 'optional' } } })
    await loadModules([mailer], { db: test.db, migrate: false, modulesDir: '.' })
    const moduleContext = forModule(as(), 'mailer')
    const refused = await requireCapability(moduleContext, 'email').catch((error: unknown) => error)
    expect(refused).toMatchObject({ code: 'FORBIDDEN', message: 'The mailer module does not have the email capability (skipped: switched off by an admin)' })
    // A refusal that names the module: the API's error handler and recordError count it for the module.
    expect(refusedModule(refused)).toBe('mailer')
    await expect(requireCapability(moduleContext, 'email')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(requireCapability(moduleContext, 'webhooks')).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringContaining('(not declared)') })
    expect(await hasCapability(moduleContext, 'email')).toBe(false)
    // Core's own context is no module's: nothing to refuse.
    await expect(requireCapability(as(), 'email')).resolves.not.toBeUndefined()
    // A context a module made up names no module core knows of: `ctx.plugin` is never read.
    await expect(requireCapability({ ...moduleContext, plugin: 'other' }, 'email')).resolves.not.toBeUndefined()
    await setOptionalCapability(as(), 'mailer', 'email', { on: true })
    await expect(requireCapability(moduleContext, 'email')).resolves.not.toBeUndefined()
    expect(await hasCapability(moduleContext, 'email')).toBe(true)
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
  })

  it('switches an optional capability on without asking again when nothing widens', async () => {
    const file = readmeCards({ http: {}, kv, content: { need: 'optional' } })
    await installSandboxPackage(as(), { file, confirm: 'readme-cards' })
    // As the runtime does after an install: the untrusted modules load again.
    await reload()
    expect((await capabilityStates(as(), 'readme-cards')).capabilities.map(item => [item.name, item.state, item.reason])).toEqual([
      ['http', 'active', null],
      ['kv', 'active', null],
      ['content', 'skipped', 'admin']
    ])
    // Only admins switch, only optional capabilities, only those the module declares.
    await expect(setOptionalCapability(as('editor'), 'readme-cards', 'content', { on: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(setOptionalCapability(as(), 'readme-cards', 'kv', { on: false })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(setOptionalCapability(as(), 'readme-cards', 'email', { on: true })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(setOptionalCapability(as(), 'readme-cards', 'telepathy', { on: true })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(setOptionalCapability(as(), 'nobody', 'content', { on: true })).rejects.toMatchObject({ code: 'NOT_FOUND' })

    // On: nothing more to agree to, audited, and what it gives works.
    expect(await setOptionalCapability(as(), 'readme-cards', 'content', { on: true })).toMatchObject({ name: 'content', state: 'active', reason: null })
    expect(await capabilityActive(test, 'readme-cards', 'content')).toBe(true)
    // Past the capability: a read model nobody serves is not there.
    await expect(sandboxCall(bridge(), 'readme-cards', 'content.read', { path: '/nobody/cards' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const [audited] = await test.owner.select().from(tables.auditLog).where(and(eq(tables.auditLog.action, 'packages.capability'), eq(tables.auditLog.targetId, 'readme-cards')))
    expect(audited).toMatchObject({ targetId: 'readme-cards', summary: 'Switched on the content capability of the readme-cards module', meta: { capability: 'content', on: true } })
    // The same version again asks nothing, and keeps it on; an update that widens it asks again.
    expect(await checkSandboxPackage(as(), { ...file, version: '1.0.1' })).toMatchObject({ asksForMore: false, consent: { capabilities: expect.arrayContaining([expect.objectContaining({ name: 'content', on: true, asksAgain: false })]) } })
    await installSandboxPackage(as(), { file: { ...file, version: '1.0.1' }, confirm: 'readme-cards' })
    expect(await capabilityActive(test, 'readme-cards', 'content')).toBe(true)
    const wider = readmeCards({ http: {}, kv: { ...kv, maxKeys: 50_000 }, content: { need: 'optional' } }, { version: '1.1.0' })
    expect((await checkSandboxPackage(as(), wider)).consent.capabilities.find(item => item.name === 'kv')).toMatchObject({ asksAgain: true, more: ['maxKeys 10000 → 50000'] })
    // Off again: refused again.
    await setOptionalCapability(as(), 'readme-cards', 'content', { on: false })
    await expect(sandboxCall(bridge(), 'readme-cards', 'content.entries', { collection: 'forms' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('keeps a module that requires accounts off, and one that may have them inactive, until accounts are on (plugin platform design §3.4)', async () => {
    const members = defineModule({ name: 'members', version: '1.0.0', description: 'Needs accounts', capabilities: { accounts: {} } })
    const guests = defineModule({ name: 'guests', version: '1.0.0', description: 'Works without accounts', capabilities: { accounts: { need: 'optional' } } })
    // Both load while accounts are off.
    await loadModules([members, guests], { db: test.db, migrate: false, modulesDir: '.' })
    await refreshInstalledModuleSwitch(test)
    // Required: it cannot be switched on, with the reason, and what accounts gives is refused meanwhile.
    await expect(setModuleEnabled(as(), 'members', { enabled: true })).rejects.toMatchObject({ code: 'CONFLICT', message: 'members requires the accounts capability, which needs setting up first: switch accounts on' })
    expect((await capabilityStates(as(), 'members')).capabilities).toMatchObject([{ name: 'accounts', need: 'required', state: 'skipped', reason: 'unavailable', needsSetup: true }])
    await expect(requireCapability(forModule(as(), 'members'), 'accounts')).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The members module does not have the accounts capability (skipped: accounts are off)' })
    // Optional: the module switches on and works, the capability inactive, and it cannot be switched on yet.
    expect(await setModuleEnabled(as(), 'guests', { enabled: true })).toMatchObject({ enabled: true })
    expect((await capabilityStates(as(), 'guests')).capabilities).toMatchObject([{ name: 'accounts', need: 'optional', state: 'skipped', needsSetup: true }])
    expect(await hasCapability(forModule(as(), 'guests'), 'accounts')).toBe(false)
    await expect(setOptionalCapability(as(), 'guests', 'accounts', { on: true })).rejects.toMatchObject({ code: 'VALIDATION', message: 'guests requires the accounts capability, which needs setting up first: switch accounts on' })

    // Accounts on (they need email first): the required one works, the optional one can be switched on.
    await updateEmailSettings(as(), { driver: 'smtp', fromName: 'Test', fromAddress: 'site@example.test', smtp: { host: 'smtp.example.test', port: 587, secure: false, username: '' } })
    await updateAccountSettings(as(), { enabled: true })
    expect(await setModuleEnabled(as(), 'members', { enabled: true })).toMatchObject({ enabled: true })
    expect((await capabilityStates(as(), 'members')).capabilities).toMatchObject([{ name: 'accounts', state: 'active', needsSetup: false }])
    await expect(requireCapability(forModule(as(), 'members'), 'accounts')).resolves.not.toBeUndefined()
    await setOptionalCapability(as(), 'guests', 'accounts', { on: true })
    expect(await hasCapability(forModule(as(), 'guests'), 'accounts')).toBe(true)
    // While a module that is on requires them, accounts stay on; an optional one doesn't hold them.
    await expect(updateAccountSettings(as(), { enabled: false })).rejects.toMatchObject({ code: 'CONFLICT', message: 'Accounts are still needed by a module with account roles or routes: switch it off first' })
    await setModuleEnabled(as(), 'members', { enabled: false })
    await updateAccountSettings(as(), { enabled: false })
    expect(await hasCapability(forModule(as(), 'guests'), 'accounts')).toBe(false)
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
  })

  it('judges a trusted module by the declaration of the version that runs, not by an update waiting for a restart', async () => {
    const mailer = defineModule({ name: 'mailer', version: '1.0.0', description: 'Sends email', capabilities: { email: {} } })
    await loadModules([mailer], { db: test.db, migrate: false, modulesDir: '.' })
    // Its update, installed and waiting for a restart, declares http instead of email.
    await test.owner.insert(tables.modulePackages).values({ name: 'mailer', version: '2.0.0', package: { capabilities: { http: { need: 'required', params: {}, lines: ['GET /hello (public)'] } } }, signedBy: 'rg-digital' })
    try {
      const running = forModule(as(), 'mailer')
      await expect(requireCapability(running, 'email')).resolves.not.toBeUndefined()
      await expect(requireCapability(running, 'http')).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The mailer module does not have the http capability (not declared)' })
      // The Modules page and its switches show the version that was agreed to last: the one waiting.
      expect((await capabilityStates(as(), 'mailer')).capabilities.map(item => item.name)).toEqual(['http'])
    } finally {
      await test.owner.delete(tables.modulePackages)
      await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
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
    await expect(setOptionalCapability(as(), 'readme-cards', 'process', { on: true })).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringContaining('readme-cards requires the process capability, which needs a trusted module') })
    // Its routes work: in the catalog, the http capability active.
    await reload()
    const [row] = await listUntrustedModuleRows(test)
    expect(untrustedModuleOf(row!, noSandbox).server?.routes.map(route => `${route.method} ${route.path}`)).toEqual(['GET /card'])
    expect(await capabilityActive(test, 'readme-cards', 'http')).toBe(true)
    // Required, the process capability refuses the install, in one sentence.
    await expect(checkSandboxPackage(as(), readmeCards({ http: {}, kv, process: { processes: { presence: { mode: 'singleton' } } } }))).rejects.toMatchObject({
      code: 'VALIDATION',
      message: 'readme-cards requires the process capability, which needs a trusted module'
    })
    // A route needs the http capability declared.
    await expect(checkSandboxPackage(as(), readmeCards({ kv }))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'capabilities', message: 'its manifest needs the http capability for GET /card (public): add capabilities.http' }] })
  })
})

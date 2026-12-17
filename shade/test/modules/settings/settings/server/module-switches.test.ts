import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import '../../../../../exports/register-modules.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { moduleState, isModuleOn, offModules, switchableModules, setModuleSwitch } from '../../../../../kernel/module-switch.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import type { Messages, ShadeChannel, ShadeMessage } from '../../../../../kernel/ports.ts'
import { systemContext, forModule, inTransaction } from '../../../../../kernel/context.ts'
import { pauseModule } from '../../../../../kernel/modules/module-switches.ts'
import { setInstalledModuleSwitch, setModuleRequirements } from '../../../../../kernel/modules/switch.ts'
import { issueFiscalRecord } from '../../../../../modules/business/fiscal-records/server/fiscal-records.ts'
// Registers the Netherlands' rules with the country registry, and business's fiscal-records switch-off guard, as the API loads them.
import '../../../../../modules/country-nl/country-nl/server/index.ts'
import { listModules, listOffModules, resumeModule, setModule } from '../../../../../modules/settings/settings/server/module-switches.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

/*
 * The Settings screen's switch per switchable module (decision 0003, point 20.5): off is a row in the kernel's
 * `module_switches`, audited, announced to the other containers, and read again into the kernel's switch
 * (kernel/module-switch.ts); resuming a paused module (point 20.6). Pausing and reading the rows are the kernel's
 * (`shade/test/kernel/modules/module-switches.test.ts`).
 */
describe('switching switchable modules', () => {
  let test: TestDatabase
  let published: [ShadeChannel, ShadeMessage][]
  beforeEach(async () => {
    test = await createTestDatabase()
    published = []
    setModuleSwitch([])
  })
  afterEach(async () => {
    setModuleSwitch([])
    resetPermissions()
    await test.drop()
  })

  const messages: Messages = {
    publish: async (channel, message) => void published.push([channel, message]),
    subscribe: async () => async () => {}
  }
  const context = (role: 'admin' | 'editor' = 'admin'): ServiceContext => testContext(test.db, {
    actor: testActor(role, role),
    messages
  })
  const auditOf = () => test.owner.select({ action: tables.auditLog.action, targetType: tables.auditLog.targetType, targetId: tables.auditLog.targetId })
    .from(tables.auditLog).where(eq(tables.auditLog.targetType, 'module'))

  it('lists the fifteen switchable modules, all on at first', async () => {
    const list = await listModules(context())
    expect(list.map(each => each.name).sort()).toEqual(['accounts', 'ai', 'business', 'cache', 'channels', 'consent', 'country-nl', 'data', 'files', 'kv', 'notify', 'programs', 'realtime', 'search', 'webhooks'])
    expect(list.every(each => each.enabled && each.state === 'on' && each.pausedAt === null && !each.pausedReason.length)).toBe(true)
    expect(switchableModules().sort()).toEqual(['accounts', 'ai', 'business', 'cache', 'channels', 'consent', 'country-nl', 'data', 'files', 'kv', 'notify', 'programs', 'realtime', 'search', 'webhooks'])
  })

  it('switches a module off and on, audits both, announces both and keeps its rows', async () => {
    const ctx = context()
    const off = await setModule(ctx, 'webhooks', { enabled: false })
    expect(off.find(each => each.name === 'webhooks')?.enabled).toBe(false)
    expect(isModuleOn('webhooks')).toBe(false)
    expect(offModules()).toEqual(['webhooks'])
    expect(published).toEqual([['modules', { kind: 'disabled' }]])
    expect(await listOffModules(ctx)).toEqual(['webhooks'])
    expect(await test.owner.select().from(tables.moduleSwitches)).toMatchObject([{ name: 'webhooks', enabled: false }])

    await setModule(ctx, 'webhooks', { enabled: true })
    expect(isModuleOn('webhooks')).toBe(true)
    expect(published.at(-1)).toEqual(['modules', { kind: 'enabled' }])
    expect(await auditOf()).toEqual([
      { action: 'modules.disable', targetType: 'module', targetId: 'webhooks' },
      { action: 'modules.enable', targetType: 'module', targetId: 'webhooks' }
    ])
  })

  it('does nothing, and says nothing, when the module already is as asked', async () => {
    await setModule(context(), 'realtime', { enabled: true })
    expect(published).toEqual([])
    expect(await auditOf()).toEqual([])
    await setModule(context(), 'realtime', { enabled: false })
    await setModule(context(), 'realtime', { enabled: false })
    expect(published).toHaveLength(1)
    expect(await auditOf()).toHaveLength(1)
  })

  it('refuses a module that has no switch, and one that does not exist', async () => {
    // Always-on modules have no switch.
    for (const required of ['audit', 'team', 'settings', 'errors', 'privacy', 'content', 'delivery']) {
      await expect(setModule(context(), required, { enabled: false })).rejects.toMatchObject({ code: 'VALIDATION' })
    }
    // A part is no module: the module is the name.
    for (const part of ['entries', 'retention', 'content-delivery']) {
      await expect(setModule(context(), part, { enabled: false })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }
    await expect(setModule(context(), 'kernel', { enabled: false })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(setModule(context(), 'nothing', { enabled: false })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(setModule(context(), 'webhooks', { enabled: 'no' } as never)).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await test.owner.select().from(tables.moduleSwitches)).toEqual([])
    expect(published).toEqual([])
  })

  it('is for admins: an editor and a visitor are refused, a signed-in editor may only read which are off', async () => {
    await expect(setModule(context('editor'), 'webhooks', { enabled: false })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listModules(context('editor'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const visitor = Object.create(context(), { actor: { value: undefined } }) as ServiceContext
    await expect(setModule(visitor, 'webhooks', { enabled: false })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(listOffModules(visitor)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await setModule(context(), 'realtime', { enabled: false })
    expect(await listOffModules(context('editor'))).toEqual(['realtime'])
  })

  describe('pausing and resuming (decision 0003, point 20.6)', () => {
    const reason = [{ kind: 'errors' as const, count: 12 }]
    const system = () => systemContext(context(), 'modules.health')

    it('resumes it for an admin: cleared, remembered, audited and announced', async () => {
      await pauseModule(system(), 'webhooks', reason)
      const before = Date.now()
      const resumed = await resumeModule(context(), 'webhooks')
      expect(resumed.find(each => each.name === 'webhooks')).toMatchObject({ state: 'on', pausedAt: null, pausedReason: [] })
      expect(moduleState('webhooks')).toBe('on')
      const [row] = await test.owner.select().from(tables.moduleSwitches)
      expect(row).toMatchObject({ name: 'webhooks', pausedAt: null, pausedReason: null })
      expect(row!.resumedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000)
      expect(published.at(-1)).toEqual(['modules', { kind: 'resumed' }])
      expect((await auditOf()).at(-1)).toEqual({ action: 'modules.resume', targetType: 'module', targetId: 'webhooks' })
    })

    it('says nothing when it is not paused, and refuses a module that cannot be paused, an unknown one and anyone but an admin', async () => {
      await resumeModule(context(), 'webhooks')
      expect(published).toEqual([])
      expect(await auditOf()).toEqual([])
      await expect(resumeModule(context(), 'audit')).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(resumeModule(context(), 'nothing')).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await pauseModule(system(), 'webhooks', reason)
      await expect(resumeModule(context('editor'), 'webhooks')).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(resumeModule(system(), 'webhooks')).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect(moduleState('webhooks')).toBe('paused')
    })

    it('switching a paused module off clears the pause, and on again starts fresh', async () => {
      await pauseModule(system(), 'webhooks', reason)
      await setModule(context(), 'webhooks', { enabled: false })
      expect(moduleState('webhooks')).toBe('off')
      await setModule(context(), 'webhooks', { enabled: true })
      expect(moduleState('webhooks')).toBe('on')
      // On again starts fresh: the fault boundary counts from now on, as after a resume.
      expect(await test.owner.select().from(tables.moduleSwitches)).toMatchObject([{ pausedAt: null, pausedReason: null, resumedAt: expect.any(Date) }])
    })
  })

  describe('the business module\'s switch-off (decision 0019 point 3.1, RS10a)', () => {
    let test: TestDatabase
    beforeEach(async () => {
      test = await createTestDatabase()
      setModuleSwitch([])
    })
    afterEach(async () => {
      setModuleSwitch([])
      setInstalledModuleSwitch([], [])
      setModuleRequirements([])
      resetPermissions()
      await test.drop()
    })
    const context = (): ServiceContext => testContext(test.db, { actor: testActor('admin', 'Admin'), messages: { publish: async () => {}, subscribe: async () => async () => {} } })
    const issue = (at: string) => inTransaction(forModule(context(), 'shop'), tx => issueFiscalRecord(tx, { series: 'invoices', kind: 'invoice', contentType: 'application/pdf', at: new Date(at), render: taken => new TextEncoder().encode(taken.number) }))

    it('refuses switching business off while a fiscal record is within retention (CONFLICT, until when), and allows it once none is', async () => {
      await issue('2026-05-01T12:00:00Z')
      await expect(setModule(context(), 'business', { enabled: false })).rejects.toMatchObject({ code: 'CONFLICT', key: 'fiscalRecords.errors.inRetention' })
      expect(isModuleOn('business')).toBe(true)
      // A record whose period has passed does not block: issued in 2000, kept until 2006 under the EU defaults.
      await issue('2000-05-01T12:00:00Z')
      await test.owner.delete(tables.fiscalRecords).where(eq(tables.fiscalRecords.number, '2026-0001'))
      const off = await setModule(context(), 'business', { enabled: false })
      expect(off.find(each => each.name === 'business')?.enabled).toBe(false)
      expect(isModuleOn('business')).toBe(false)
    })

    it('refuses switching business off while an installed module that is on requires it', async () => {
      setInstalledModuleSwitch(['acme-shop'], ['acme-shop'])
      setModuleRequirements([['acme-shop', ['business']]])
      await expect(setModule(context(), 'business', { enabled: false })).rejects.toMatchObject({ code: 'CONFLICT', key: 'settings.errors.neededBy' })
      expect(isModuleOn('business')).toBe(true)
    })
  })
})

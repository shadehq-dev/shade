import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import '../../../../exports/register-modules.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { moduleState, isModuleOn, offModules, switchableModules, pausedModules, setModuleSwitch } from '../../../../kernel/module-switch.ts'
import { resetPermissions } from '../../../../kernel/permissions.ts'
import type { Messages, ShadeChannel, ShadeMessage } from '../../../../kernel/ports.ts'
import { systemContext } from '../../../../kernel/context.ts'
import { listModules, listOffModules, pauseModule, refreshModuleSwitch, resumeModule, setModule } from '../../../../features/settings/server/module-switches.ts'
import { testActor, testContext } from '../../../testing/context.ts'

/*
 * The switch per switchable module (decision 0003, point 20.5): off is a row in `module_switches`, audited, announced to
 * the other containers, and read again into the kernel's switch (kernel/module-switch.ts).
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
  const auditOf = () => test.db.select({ action: tables.auditLog.action, targetType: tables.auditLog.targetType, targetId: tables.auditLog.targetId })
    .from(tables.auditLog).where(eq(tables.auditLog.targetType, 'feature'))

  it('lists the eight switchable modules, all on at first', async () => {
    const list = await listModules(context())
    expect(list.map(each => each.name).sort()).toEqual(['data', 'files', 'notify', 'realtime', 'search', 'webhooks'])
    expect(list.every(each => each.enabled && each.state === 'on' && each.pausedAt === null && !each.pausedReason.length)).toBe(true)
    expect(switchableModules().sort()).toEqual(['data', 'files', 'notify', 'realtime', 'search', 'webhooks'])
  })

  it('switches a module off and on, audits both, announces both and keeps its rows', async () => {
    const ctx = context()
    const off = await setModule(ctx, 'webhooks', { enabled: false })
    expect(off.find(each => each.name === 'webhooks')?.enabled).toBe(false)
    expect(isModuleOn('webhooks')).toBe(false)
    expect(offModules()).toEqual(['webhooks'])
    expect(published).toEqual([['features', { kind: 'disabled' }]])
    expect(await listOffModules(ctx)).toEqual(['webhooks'])
    expect(await test.db.select().from(tables.moduleSwitches)).toMatchObject([{ name: 'webhooks', enabled: false }])

    await setModule(ctx, 'webhooks', { enabled: true })
    expect(isModuleOn('webhooks')).toBe(true)
    expect(published.at(-1)).toEqual(['features', { kind: 'enabled' }])
    expect(await auditOf()).toEqual([
      { action: 'features.disable', targetType: 'feature', targetId: 'webhooks' },
      { action: 'features.enable', targetType: 'feature', targetId: 'webhooks' }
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
    // Always-on modules, and a switched one whose switch is not built yet (accounts).
    for (const required of ['audit', 'team', 'settings', 'errors', 'privacy', 'content', 'delivery', 'accounts']) {
      await expect(setModule(context(), required, { enabled: false })).rejects.toMatchObject({ code: 'VALIDATION' })
    }
    // A part is no module: the module is the name.
    for (const part of ['entries', 'retention', 'content-delivery']) {
      await expect(setModule(context(), part, { enabled: false })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }
    await expect(setModule(context(), 'kernel', { enabled: false })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(setModule(context(), 'nothing', { enabled: false })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(setModule(context(), 'webhooks', { enabled: 'no' } as never)).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await test.db.select().from(tables.moduleSwitches)).toEqual([])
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

  it('reads the switch again from Postgres, as a container does at start, on a message and every 60 seconds', async () => {
    await setModule(context(), 'webhooks', { enabled: false })
    setModuleSwitch([])
    expect(isModuleOn('webhooks')).toBe(true)
    await refreshModuleSwitch(test.db)
    expect(isModuleOn('webhooks')).toBe(false)
  })

  it('ignores a stored row for a module that cannot be switched off', async () => {
    await test.db.insert(tables.moduleSwitches).values([{ name: 'audit', enabled: false }, { name: 'files', enabled: false }])
    await refreshModuleSwitch(test.db)
    expect(offModules()).toEqual(['files'])
    expect(isModuleOn('audit')).toBe(true)
  })
  describe('pausing and resuming (decision 0003, point 20.6)', () => {
    const reason = [{ kind: 'errors' as const, count: 12 }]
    const system = () => systemContext(context(), 'features.health')

    it('pauses an switchable module as the system: stored with why, audited, announced and followed by every container', async () => {
      expect(await pauseModule(system(), 'webhooks', reason)).toBe(true)
      expect(moduleState('webhooks')).toBe('paused')
      expect(pausedModules()).toEqual(['webhooks'])
      expect(published).toEqual([['features', { kind: 'paused' }]])
      expect(await test.db.select().from(tables.moduleSwitches)).toMatchObject([{ name: 'webhooks', enabled: true, pausedReason: reason }])
      const listed = (await listModules(context())).find(each => each.name === 'webhooks')
      expect(listed).toMatchObject({ enabled: true, state: 'paused', pausedReason: reason })
      expect(listed?.pausedAt).toEqual(expect.any(String))
      expect(await auditOf()).toEqual([{ action: 'features.pause', targetType: 'feature', targetId: 'webhooks' }])
      // The admin keeps the screens of a paused module (it only hides those that are off).
      expect(await listOffModules(context())).toEqual([])
      // Another container reads it from Postgres.
      setModuleSwitch([])
      await refreshModuleSwitch(test.db)
      expect(moduleState('webhooks')).toBe('paused')
    })

    it('does not pause twice, a module that is off, or one that is required, and refuses anyone but the system', async () => {
      await pauseModule(system(), 'webhooks', reason)
      expect(await pauseModule(system(), 'webhooks', reason)).toBe(false)
      await setModule(context(), 'realtime', { enabled: false })
      expect(await pauseModule(system(), 'realtime', reason)).toBe(false)
      expect(await pauseModule(system(), 'entries', reason)).toBe(false)
      await expect(pauseModule(context(), 'realtime', reason)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(pauseModule(context('editor'), 'realtime', reason)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect((await auditOf()).filter(entry => entry.action === 'features.pause')).toHaveLength(1)
      expect(published.filter(([, message]) => message.kind === 'paused')).toHaveLength(1)
    })

    it('resumes it for an admin: cleared, remembered, audited and announced', async () => {
      await pauseModule(system(), 'webhooks', reason)
      const before = Date.now()
      const resumed = await resumeModule(context(), 'webhooks')
      expect(resumed.find(each => each.name === 'webhooks')).toMatchObject({ state: 'on', pausedAt: null, pausedReason: [] })
      expect(moduleState('webhooks')).toBe('on')
      const [row] = await test.db.select().from(tables.moduleSwitches)
      expect(row).toMatchObject({ name: 'webhooks', pausedAt: null, pausedReason: null })
      expect(row!.resumedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000)
      expect(published.at(-1)).toEqual(['features', { kind: 'resumed' }])
      expect((await auditOf()).at(-1)).toEqual({ action: 'features.resume', targetType: 'feature', targetId: 'webhooks' })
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
      // On again starts fresh: the health round counts from now on, as after a resume.
      expect(await test.db.select().from(tables.moduleSwitches)).toMatchObject([{ pausedAt: null, pausedReason: null, resumedAt: expect.any(Date) }])
    })

    it('ignores a stored pause for a module that cannot be paused', async () => {
      await test.db.insert(tables.moduleSwitches).values({ name: 'audit', pausedAt: new Date(), pausedReason: reason })
      await refreshModuleSwitch(test.db)
      expect(pausedModules()).toEqual([])
    })
  })
})

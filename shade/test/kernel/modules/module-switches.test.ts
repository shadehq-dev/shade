import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import '../../../exports/register-modules.ts'
import { systemContext, type ServiceContext } from '../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import * as tables from '../../../exports/tables-all.ts'
import { isModuleOn, moduleState, offModules, pausedModules, setModuleSwitch } from '../../../kernel/module-switch.ts'
import { measureModules } from '../../../kernel/modules/fault-boundary.ts'
import { pauseModule, refreshModuleSwitch } from '../../../kernel/modules/module-switches.ts'
import { AUDIT_RECORD, subscribersOf, unsubscribe } from '../../../kernel/events/index.ts'
import { configureLog } from '../../../kernel/log.ts'
import { resetPermissions } from '../../../kernel/permissions.ts'
import type { Messages, ShadeChannel, ShadeMessage } from '../../../kernel/ports.ts'
import { subscribeAudit } from '../../../modules/audit/audit/server/audit.ts'
// The errors part sets the fault boundary's ports when it loads.
import '../../../modules/errors/errors/server/index.ts'
import { listModules, listOffModules, setModule } from '../../../modules/settings/settings/server/module-switches.ts'
import { testActor, testContext } from '../../testing/context.ts'

/*
 * The kernel's module switch (decision 0003, points 20.5 and 20.6; decision 0019 point 1.1): the `module_switches` rows,
 * read into the in-memory switch at start, on a message, every 60 seconds and after Redis comes back (so a pause survives
 * a Redis wipe), and pausing as the system, audited through the kernel's recordAudit, whose record the audit module hears
 * on the bus in the same transaction (decision 0019 point 9). An admin's switch and resume are the settings part's
 * (`shade/test/modules/settings/settings/server/module-switches.test.ts`).
 */
describe('the module switch in the kernel', () => {
  let test: TestDatabase
  let published: [ShadeChannel, ShadeMessage][]
  beforeEach(async () => {
    test = await createTestDatabase()
    published = []
    setModuleSwitch([])
  })
  afterEach(async () => {
    setModuleSwitch([])
    // A test that unsubscribed the audit module's in-transaction subscriber puts it back.
    if (!subscribersOf(AUDIT_RECORD).some(subscriber => subscriber.key === 'audit')) subscribeAudit()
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
  const system = () => systemContext(context(), 'modules.health')
  const auditOf = () => test.owner.select({ action: tables.auditLog.action, targetType: tables.auditLog.targetType, targetId: tables.auditLog.targetId })
    .from(tables.auditLog).where(eq(tables.auditLog.targetType, 'module'))
  const reason = [{ kind: 'errors' as const, count: 12 }]

  it('reads the switch again from Postgres, as a container does at start, on a message, every 60 seconds and after Redis comes back', async () => {
    await setModule(context(), 'webhooks', { enabled: false })
    setModuleSwitch([])
    expect(isModuleOn('webhooks')).toBe(true)
    await refreshModuleSwitch(test.db)
    expect(isModuleOn('webhooks')).toBe(false)
  })

  it('ignores a stored row for a module that cannot be switched off or paused', async () => {
    await test.owner.insert(tables.moduleSwitches).values([{ name: 'audit', enabled: false }, { name: 'files', enabled: false }, { name: 'content', pausedAt: new Date(), pausedReason: reason }])
    await refreshModuleSwitch(test.db)
    expect(offModules()).toEqual(['files'])
    expect(pausedModules()).toEqual([])
    expect(isModuleOn('audit')).toBe(true)
  })

  it('refuses a row whose name no module has at start, and leaves the switch as it was', async () => {
    await setModule(context(), 'webhooks', { enabled: false })
    // A part's name is no module's: the switch is keyed by module.
    await test.owner.insert(tables.moduleSwitches).values([{ name: 'entries', enabled: false }, { name: 'ghost', enabled: false }])
    await expect(refreshModuleSwitch(test.db, { atStart: true })).rejects.toThrow('The module switch has rows for "entries", "ghost", which no module in shade/exports/modules.ts has')
    expect(offModules()).toEqual(['webhooks'])
  })

  it('skips such a row with a warning after the start (an older container beside a newer release), in every read', async () => {
    const lines: string[] = []
    const undoLog = configureLog({ write: line => void lines.push(line) })
    try {
      await setModule(context(), 'webhooks', { enabled: false })
      await test.owner.insert(tables.moduleSwitches).values([{ name: 'ghost', enabled: false }])
      setModuleSwitch([])
      await refreshModuleSwitch(test.db)
      expect(offModules()).toEqual(['webhooks'])
      expect((await listModules(context())).map(each => each.name)).not.toContain('ghost')
      expect((await measureModules(test.db, undefined, [], new Date())).map(each => each.module)).not.toContain('ghost')
      const warnings = lines.map(line => JSON.parse(line) as { level: string, msg: string, modules?: string[] }).filter(line => line.level === 'warn')
      expect(warnings).toHaveLength(3)
      expect(warnings[0]).toMatchObject({ msg: 'the module switch skipped its rows for "ghost", which no module of this release has', modules: ['ghost'] })
    } finally {
      undoLog()
    }
  })

  it('pauses a switchable module as the system: stored with why, audited, announced and followed by every container', async () => {
    expect(await pauseModule(system(), 'webhooks', reason)).toBe(true)
    expect(moduleState('webhooks')).toBe('paused')
    expect(pausedModules()).toEqual(['webhooks'])
    expect(published).toEqual([['modules', { kind: 'paused' }]])
    expect(await test.owner.select().from(tables.moduleSwitches)).toMatchObject([{ name: 'webhooks', enabled: true, pausedReason: reason }])
    const listed = (await listModules(context())).find(each => each.name === 'webhooks')
    expect(listed).toMatchObject({ enabled: true, state: 'paused', pausedReason: reason })
    expect(listed?.pausedAt).toEqual(expect.any(String))
    expect(await auditOf()).toEqual([{ action: 'modules.pause', targetType: 'module', targetId: 'webhooks' }])
    // The admin keeps the screens of a paused module (it only hides those that are off).
    expect(await listOffModules(context())).toEqual([])
    // Another container, or this one after Redis lost every message, reads it from Postgres.
    setModuleSwitch([])
    await refreshModuleSwitch(test.db)
    expect(moduleState('webhooks')).toBe('paused')
  })

  it('does not pause twice, a module that is off, or one without a switch, and refuses anyone but the system', async () => {
    await pauseModule(system(), 'webhooks', reason)
    expect(await pauseModule(system(), 'webhooks', reason)).toBe(false)
    await setModule(context(), 'realtime', { enabled: false })
    expect(await pauseModule(system(), 'realtime', reason)).toBe(false)
    expect(await pauseModule(system(), 'content', reason)).toBe(false)
    await expect(pauseModule(context(), 'realtime', reason)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(pauseModule(context('editor'), 'realtime', reason)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await auditOf()).filter(entry => entry.action === 'modules.pause')).toHaveLength(1)
    expect(published.filter(([, message]) => message.kind === 'paused')).toHaveLength(1)
  })

  it('never pauses unaudited: without the audit module\'s subscriber the record is refused and nothing is stored', async () => {
    unsubscribe(AUDIT_RECORD, 'audit')
    await expect(pauseModule(system(), 'webhooks', reason)).rejects.toThrow('no in-transaction subscriber')
    expect(moduleState('webhooks')).toBe('on')
    expect(await test.owner.select().from(tables.moduleSwitches)).toEqual([])
    expect(await test.owner.$count(tables.auditLog)).toBe(0)
  })
})

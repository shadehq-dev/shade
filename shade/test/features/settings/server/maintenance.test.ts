import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { systemContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import * as tables from '../../../../exports/tables.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { log } from '../../../../kernel/log.ts'
import { isMaintenanceOn, maintenanceState, setMaintenance, setMaintenanceForced } from '../../../../kernel/maintenance.ts'
import { can } from '../../../../kernel/permissions.ts'
import type { Messages, ShadeChannel, ShadeMessage } from '../../../../kernel/ports.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { isAssignable } from '../../../../features/team/shared/roles.ts'
import { getMaintenance, readMaintenance, refreshMaintenance, setMaintenanceMode, switchMaintenanceAsSystem } from '../../../../features/settings/server/maintenance.ts'

/*
 * Maintenance mode's switch (decision 0002 point 16.1): one row owned by settings, audited, announced on `maintenance`, and
 * read again into the kernel's state. Only the admin role switches it (point 3); the console and a restore as the system.
 */
describe.skipIf(!TEST_DATABASE_URL)('maintenance mode\'s switch', () => {
  let test: TestDatabase
  let published: [ShadeChannel, ShadeMessage][]
  beforeEach(async () => {
    test = await createTestDatabase()
    published = []
  })
  afterEach(async () => {
    setMaintenance()
    setMaintenanceForced(false)
    await test.drop()
  })

  const messages: Messages = {
    publish: async (channel, message) => void published.push([channel, message]),
    subscribe: async () => async () => {}
  }
  const context = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: role === 'admin' ? 'Anna Admin' : 'Eddie Editor' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    messages
  })
  const audit = () => test.db.select().from(tables.auditLog).then(rows => rows.filter(row => row.action.startsWith('maintenance.')).map(row => [row.action, row.summary, row.actorName]))

  it('is the admin role\'s only: never an editor\'s, never part of a custom role', async () => {
    expect(can({ role: 'admin' }, 'maintenance.manage')).toBe(true)
    expect(can({ role: 'editor' }, 'maintenance.manage')).toBe(false)
    expect(isAssignable('maintenance.manage')).toBe(false)
    await expect(setMaintenanceMode(context('editor'), { on: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await readMaintenance(test.db)).toMatchObject({ on: false })
  })

  it('switches on with a message, audited and announced, and this container follows at once; off drops the message', async () => {
    const info = await setMaintenanceMode(context(), { on: true, message: '  Back at noon  ' })
    expect(info).toMatchObject({ on: true, message: 'Back at noon', by: 'Anna Admin', forced: false })
    expect(info.since).toEqual(expect.any(String))
    expect(isMaintenanceOn()).toBe(true)
    expect(maintenanceState().message).toBe('Back at noon')
    expect(published).toEqual([['maintenance', { kind: 'on' }]])

    // A new message keeps since when and by whom.
    const changed = await setMaintenanceMode(context(), { on: true, message: 'Back at one' })
    expect(changed).toMatchObject({ on: true, message: 'Back at one', since: info.since, by: 'Anna Admin' })

    const off = await setMaintenanceMode(context(), { on: false, message: 'ignored' })
    expect(off).toEqual({ on: false, message: null, since: null, by: null, forced: false })
    expect(isMaintenanceOn()).toBe(false)
    const [row] = await test.db.select().from(tables.maintenance).where(eq(tables.maintenance.id, 1))
    expect(row).toMatchObject({ on: false, message: null, since: null, byName: null })
    expect(await audit()).toEqual([
      ['maintenance.on', 'Switched maintenance mode on', 'Anna Admin'],
      ['maintenance.on', 'Changed the maintenance message', 'Anna Admin'],
      ['maintenance.off', 'Switched maintenance mode off', 'Anna Admin']
    ])
  })

  it('writes, audits and announces nothing when nothing changes', async () => {
    await setMaintenanceMode(context(), { on: false })
    await setMaintenanceMode(context(), { on: true, message: 'Same' })
    await setMaintenanceMode(context(), { on: true, message: 'Same' })
    expect(await audit()).toHaveLength(1)
    expect(published).toHaveLength(1)
  })

  it('takes plain text only, at most 200 characters on one line, without markup', async () => {
    for (const message of ['x'.repeat(201), '<b>bold</b>', 'two\nlines']) {
      await expect(setMaintenanceMode(context(), { on: true, message })).rejects.toMatchObject({ code: 'VALIDATION' })
    }
    expect(await readMaintenance(test.db)).toMatchObject({ on: false })
    expect((await setMaintenanceMode(context(), { on: true, message: 'x'.repeat(200) })).message).toHaveLength(200)
  })

  it('lets any signed-in team member read it (the gate refuses the others first), and says when the environment forces it', async () => {
    await setMaintenanceMode(context(), { on: true })
    setMaintenanceForced(true)
    expect(await getMaintenance(context('editor'))).toMatchObject({ on: true, message: null, forced: true })
    await expect(getMaintenance(Object.create(context(), { actor: { value: null } }) as ServiceContext)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('is switched by the console and a restore as the system only, and every container reads it again', async () => {
    const system = systemContext(context(), 'restore')
    expect(await switchMaintenanceAsSystem(system, true, 'Restored')).toBe(true)
    expect(await switchMaintenanceAsSystem(system, true, 'Restored')).toBe(false)
    expect(await readMaintenance(test.db)).toMatchObject({ on: true, message: 'Restored', by: 'system: restore' })
    await expect(switchMaintenanceAsSystem(context(), false)).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Another container: what Postgres says, once it re-reads.
    setMaintenance()
    await refreshMaintenance(test.db)
    expect(isMaintenanceOn()).toBe(true)
    expect(await switchMaintenanceAsSystem(system, false)).toBe(true)
    expect(isMaintenanceOn()).toBe(false)
    expect((await audit()).map(([action, , actor]) => [action, actor])).toEqual([['maintenance.on', 'system: restore'], ['maintenance.off', 'system: restore']])
  })
})

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { deleteTimeRules, ensureTimeRules, findTimeRules, saveTimeRules } from '../../../../modules/business/time-rules/server/time-rules.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { forModule, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { testActor, testContext } from '../../../testing/context.ts'

describe('time rules (decision 0002 point 21.4)', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.owner.delete(tables.timeRules)
  })

  const core = (): ServiceContext => testContext(test.db, { actor: testActor('admin', 'Admin') })
  const ctx = (plugin = 'salon'): ServiceContext => forModule(core(), plugin)
  const day = [{ from: '09:00', to: '17:00' }]
  const now = new Date('2026-11-18T10:00:00Z')

  it('makes rules closed the first time, in the site\'s time zone, and finds only rules that exist', async () => {
    expect(await findTimeRules(ctx(), 'location:noord')).toBeNull()
    const made = await ensureTimeRules(ctx(), 'default')
    expect(made).toMatchObject({ key: 'default', timeZone: 'Europe/Amsterdam', rules: { week: [[], [], [], [], [], [], []], exceptions: [] } })
    expect(await ensureTimeRules(ctx(), 'default')).toEqual(made)
  })

  it('saves rules, audited, drops exceptions that are over, and refuses a save over a newer one', async () => {
    const saved = await saveTimeRules(ctx(), 'default', { week: [day, day, day, day, day, [], []], exceptions: [{ kind: 'closed', date: '2026-01-01' }, { kind: 'closed', date: '2026-12-25', every: 'year' }], baseUpdatedAt: null }, now)
    expect(saved.rules.exceptions.map(exception => exception.date)).toEqual(['2026-12-25'])
    expect((await test.owner.select().from(tables.auditLog)).some(entry => entry.action === 'time-rules.update')).toBe(true)
    // A screen that read none, or an older save, is refused.
    await expect(saveTimeRules(ctx(), 'default', { baseUpdatedAt: null }, now)).rejects.toMatchObject({ code: 'CONFLICT', key: 'common.errors.changedMeanwhile' })
    await expect(saveTimeRules(ctx(), 'default', { baseUpdatedAt: '2020-01-01T00:00:00.000Z' }, now)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(saveTimeRules(ctx(), 'default', { week: [[{ from: '12:00', to: '09:00' }], [], [], [], [], [], []] }, now)).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await saveTimeRules(ctx(), 'default', { baseUpdatedAt: saved.updatedAt }, now)).rules.week[0]).toEqual([])
  })

  it('keeps each plugin to its own rules, and removes them', async () => {
    await saveTimeRules(ctx('salon'), 'location:noord', { week: [day, [], [], [], [], [], []] }, now)
    expect(await findTimeRules(ctx('shop'), 'location:noord')).toBeNull()
    expect(await deleteTimeRules(ctx('shop'), 'location:noord')).toBe(false)
    expect(await deleteTimeRules(ctx('salon'), 'location:noord')).toBe(true)
    expect(await findTimeRules(ctx('salon'), 'location:noord')).toBeNull()
    await expect(ensureTimeRules(forModule(core(), 'salon'), 'Not A Key')).rejects.toThrow(/small letters/)
    await expect(ensureTimeRules(core(), 'default')).rejects.toThrow(/context SHADE gave/)
  })
})

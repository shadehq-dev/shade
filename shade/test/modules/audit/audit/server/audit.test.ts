import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { testContext } from '../../../../testing/context.ts'
import { auditLog } from '../../../../../modules/audit/audit/server/audit.sql.ts'
import { AUDIT_TOTAL_CAP } from '../../../../../modules/audit/audit/shared/audit.ts'
import { listAudit, listAuditActions } from '../../../../../modules/audit/audit/server/index.ts'
import { recordAudit, recordAuditAlone } from '../../../../../kernel/events/index.ts'

/* The audit list's own filters (decision 0018 point 12): whole days in UTC, both ends inclusive; the recorded actions; a malformed action. */
describe('listing the audit log', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  const as = (role: 'admin' | 'ai'): ServiceContext =>
    testContext(test.db, { actor: { id: '00000000-0000-4000-8000-000000000001', role, name: 'Someone' } })

  const at = (createdAt: string, action: string) => ({ action, targetType: 'user', summary: createdAt, via: 'admin' as const, createdAt: new Date(createdAt) })

  it('keeps whole days in UTC, both ends included', async () => {
    await test.owner.insert(auditLog).values([
      at('2026-11-09T23:59:59.999Z', 'team.login'),
      at('2026-11-10T00:00:00.000Z', 'team.login'),
      at('2026-11-10T23:59:59.999Z', 'team.login'),
      at('2026-11-11T00:00:00.000Z', 'team.login')
    ])
    const day = await listAudit(as('admin'), { from: '2026-11-10', to: '2026-11-10', order: 'asc' })
    expect(day.items.map(item => item.createdAt)).toEqual(['2026-11-10T00:00:00.000Z', '2026-11-10T23:59:59.999Z'])
    expect(day.total).toBe(2)
    expect((await listAudit(as('admin'), { from: '2026-11-10' })).total).toBe(3)
    expect((await listAudit(as('admin'), { to: '2026-11-10' })).total).toBe(3)
  })

  it('lists the recorded actions once each, sorted, and refuses a malformed action when recording', async () => {
    await test.owner.insert(auditLog).values([at('2026-11-10T00:00:00Z', 'team.login'), at('2026-11-10T01:00:00Z', 'team.login'), at('2026-11-10T02:00:00Z', 'collections.pages.publish')])
    expect(await listAuditActions(as('admin'))).toEqual(['collections.pages.publish', 'team.login'])
    await expect(test.db.transaction(tx => recordAudit({ db: tx }, as('admin'), { action: 'Not An Action', targetType: 'user', summary: 'x' }))).rejects.toThrow('Invalid audit action')
    expect(await test.owner.$count(auditLog)).toBe(3)
  })

  it('lists the recorded actions by a skip-scan over the action index, however many rows each has', async () => {
    const actions = ['collections.pages.publish', 'media.upload', 'settings.update', 'team.login', 'webhooks.create']
    await test.owner.insert(auditLog).values(actions.flatMap((action, index) => Array.from({ length: 40 }, (_, row) => at(`2026-11-10T${String(index).padStart(2, '0')}:${String(row).padStart(2, '0')}:00Z`, action))))
    expect(await test.owner.$count(auditLog)).toBe(200)
    expect(await listAuditActions(as('admin'))).toEqual(actions)
  })

  it('caps the list\'s total at 1,000: exact below it, the cap beyond', async () => {
    await test.owner.insert(auditLog).values([at('2026-11-10T00:00:00Z', 'team.login')])
    expect((await listAudit(as('admin'), {})).total).toBe(1)
    await test.owner.insert(auditLog).values(Array.from({ length: AUDIT_TOTAL_CAP + 5 }, (_, row) => at(`2026-11-11T00:${String(row % 60).padStart(2, '0')}:${String(row % 60).padStart(2, '0')}.000Z`, 'team.login')))
    const listed = await listAudit(as('admin'), {})
    expect(listed.total).toBe(AUDIT_TOTAL_CAP)
    expect(listed.items).toHaveLength(listed.perPage)
    // A filter that matches fewer rows than the cap still counts exactly.
    expect((await listAudit(as('admin'), { action: 'settings.update' })).total).toBe(0)
  })

  it('records only in a transaction, so the entry goes with the change it is about', async () => {
    const entry = { action: 'settings.update', targetType: 'settings', summary: 'Changed the site name' }
    const nobody = { actor: null, via: 'admin' as const }
    await expect(recordAudit(test, nobody, entry)).rejects.toThrow('outside a transaction')
    expect(await test.owner.$count(auditLog)).toBe(0)
    await expect(test.db.transaction(async (tx) => {
      await recordAudit({ db: tx }, nobody, entry)
      throw new Error('The change failed')
    })).rejects.toThrow('The change failed')
    expect(await test.owner.$count(auditLog)).toBe(0)
    await test.db.transaction(tx => recordAudit({ db: tx }, nobody, entry))
    expect(await test.owner.$count(auditLog)).toBe(1)
    // The exception, for what no SHADE transaction holds (Better Auth's own writes, an email that went): one of its own.
    await recordAuditAlone(test, nobody, entry)
    expect(await test.owner.$count(auditLog)).toBe(2)
  })

  it('needs audit.read', async () => {
    await expect(listAudit(as('ai'), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listAuditActions(as('ai'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})

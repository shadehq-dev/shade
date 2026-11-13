import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { auditLog } from '../../../../features/audit/server/audit.sql.ts'
import { listAudit, listAuditActions, recordAudit } from '../../../../features/audit/server/audit.ts'

/* The audit list's own filters (decision 0019 point 12): whole days in UTC, both ends inclusive; the recorded actions; a malformed action. */
describe.skipIf(!TEST_DATABASE_URL)('listing the audit log', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  const as = (role: 'admin' | 'ai'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: '00000000-0000-4000-8000-000000000001', role, name: 'Someone' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  } as unknown as ServiceContext)

  const at = (createdAt: string, action: string) => ({ action, targetType: 'user', summary: createdAt, via: 'admin' as const, createdAt: new Date(createdAt) })

  it('keeps whole days in UTC, both ends included', async () => {
    await test.db.insert(auditLog).values([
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
    await test.db.insert(auditLog).values([at('2026-11-10T00:00:00Z', 'team.login'), at('2026-11-10T01:00:00Z', 'team.login'), at('2026-11-10T02:00:00Z', 'collections.pages.publish')])
    expect(await listAuditActions(as('admin'))).toEqual(['collections.pages.publish', 'team.login'])
    await expect(recordAudit(test.db, as('admin'), { action: 'Not An Action', targetType: 'user', summary: 'x' })).rejects.toThrow('Invalid audit action')
    expect(await test.db.$count(auditLog)).toBe(3)
  })

  it('needs audit.read', async () => {
    await expect(listAudit(as('ai'), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listAuditActions(as('ai'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})

import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { auditLog } from '../../../../features/audit/server/audit.sql.ts'
import { recordRefusal, type Refusal } from '../../../../features/audit/server/refusals.ts'

/* Refusals as audit entries (plan F2a): one entry per subject and window, every one without a window, never a throw. */
describe('recording a refusal', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  const refusal = (subject: string, windowMs: number | null = 60_000): Refusal => ({
    kind: 'rate-limit',
    subject,
    windowMs,
    action: 'protection.rate-limited',
    targetType: 'route',
    targetId: 'probe',
    summary: 'Refused requests to probe'
  })
  const entries = () => test.db.select().from(auditLog)

  it('makes 1,000 refusals of one subject in a window one entry, and records the next window and another subject', async () => {
    const { counters } = memoryCoordination()
    const on = { db: test.db, counters, actor: null, via: 'api' as const }
    const now = Date.UTC(2026, 10, 18, 10, 0, 30)
    const written = await Promise.all(Array.from({ length: 1000 }, () => recordRefusal(on, refusal('route:client-a'), now)))
    expect(written.filter(Boolean)).toHaveLength(1)
    expect(await entries()).toHaveLength(1)

    await recordRefusal(on, refusal('route:client-b'), now)
    await recordRefusal(on, refusal('route:client-a'), now + 60_000)
    expect(await entries()).toHaveLength(3)
  })

  it('records every refusal without a window, and keeps the reason with the entry', async () => {
    const on = { db: test.db, actor: null, via: 'admin' as const }
    for (let i = 0; i < 3; i++) await recordRefusal(on, { ...refusal('password', null), reason: 'wrong-password', action: 'team.login-failed', targetType: 'team-member', meta: { method: 'password' } })
    const rows = await entries()
    expect(rows).toHaveLength(3)
    expect(rows[0]!.meta).toEqual({ method: 'password', reason: 'wrong-password' })
    expect(rows[0]!.actorId).toBeNull()
  })

  it('never throws when it cannot record: the refusal stands, and the reporter is told why', async () => {
    const { counters } = memoryCoordination()
    const reported: unknown[] = []
    await test.db.execute(sql`drop table audit_log cascade`)
    expect(await recordRefusal({ db: test.db, counters, actor: null, via: 'api', report: error => reported.push(error) }, refusal('route:client-a'))).toBe(false)
    expect(reported).toHaveLength(1)
    // A window marker without the counters is a caller's mistake, reported the same way.
    expect(await recordRefusal({ db: test.db, actor: null, via: 'api', report: error => reported.push(error) }, refusal('route:client-a'))).toBe(false)
    expect(String(reported[1])).toContain('needs the counters')
  })
})

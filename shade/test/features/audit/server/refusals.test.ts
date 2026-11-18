import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { systemActor } from '../../../../kernel/actor.ts'
import { auditLog } from '../../../../features/audit/server/audit.sql.ts'
import { recordPluginRefusal, recordRefusal, type RefusalRecord } from '../../../../features/audit/server/refusals.ts'

/* Refusals as audit entries (plan F2a): one entry per subject and window, every one without a window, never a throw. */
describe('recording a refusal', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  const refusal = (subject: string, windowMs: number | null = 60_000): RefusalRecord => ({
    kind: 'rate-limit',
    subject,
    windowMs,
    via: 'api',
    action: 'protection.rate-limited',
    targetType: 'route',
    targetId: 'probe',
    summary: 'Refused requests to probe'
  })
  const entries = () => test.db.select().from(auditLog)

  it('makes 1,000 refusals of one subject in a window one entry, and records the next window and another subject', async () => {
    const { counters } = memoryCoordination()
    const on = { db: test.db, counters }
    const now = Date.UTC(2026, 10, 18, 10, 0, 30)
    const written = await Promise.all(Array.from({ length: 1000 }, () => recordRefusal(on, refusal('route:client-a'), now)))
    expect(written.filter(Boolean)).toHaveLength(1)
    expect(await entries()).toHaveLength(1)

    await recordRefusal(on, refusal('route:client-b'), now)
    await recordRefusal(on, refusal('route:client-a'), now + 60_000)
    expect(await entries()).toHaveLength(3)
  })

  it('records every refusal without a window, and keeps the reason with the entry', async () => {
    const on = { db: test.db }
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
    expect(await recordRefusal({ db: test.db, counters, report: error => reported.push(error) }, refusal('route:client-a'))).toBe(false)
    expect(reported).toHaveLength(1)
    // A window marker without the counters is a caller's mistake, reported the same way.
    expect(await recordRefusal({ db: test.db, report: error => reported.push(error) }, refusal('route:client-a'))).toBe(false)
    expect(String(reported[1])).toContain('needs the counters')
  })

  it('records a plugin\'s refusal as its own audit action, once per subject and window, and refuses another plugin\'s action', async () => {
    const { counters } = memoryCoordination()
    const ctx = { db: test.db, counters, actor: systemActor('test'), via: 'api', plugin: 'payments' } as ServiceContext
    const now = Date.UTC(2026, 10, 18, 10, 0, 30)
    const refused = { action: 'payments.webhook-refused', subject: 'mollie', summary: 'Refused a payment webhook', reason: 'unknown-payment', windowMs: 60_000 }
    expect(await recordPluginRefusal(ctx, refused, now)).toBe(true)
    expect(await recordPluginRefusal(ctx, refused, now + 1000)).toBe(false)
    const rows = await entries()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ action: 'payments.webhook-refused', targetType: 'plugin', targetId: 'payments', meta: { reason: 'unknown-payment' } })
    await expect(recordPluginRefusal(ctx, { ...refused, action: 'commerce.refused' }, now)).rejects.toThrow('own audit action')
    await expect(recordPluginRefusal({ ...ctx, plugin: undefined } as ServiceContext, refused, now)).rejects.toThrow('context SHADE gave')
    await expect(recordPluginRefusal(ctx, { ...refused, windowMs: 10 }, now)).rejects.toThrow('at least a minute')
  })
})

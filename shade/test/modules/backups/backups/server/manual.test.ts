import { asTestContext } from '../../../../../test/testing/context.ts'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { isBackupBusy, provideManualBackup, requestBackupNow } from '../../../../../modules/backups/backups/server/manual.ts'
import { consumedQueues } from '../../../../../kernel/queue/queue.ts'
import type { Actor } from '../../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { memoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { log } from '../../../../../kernel/log.ts'
import { trace } from '../../../../../kernel/trace.ts'

describe('"Back up now" (decision 0007 point 9, step 3)', () => {
  let test: TestDatabase
  const admin: Actor = { id: '00000000-0000-4000-8000-0000000000a1', role: 'admin', name: 'Ann' }
  const editor: Actor = { id: '00000000-0000-4000-8000-0000000000b2', role: 'editor', name: 'Ed' }
  const system: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'queue.backups.manual' }
  const coordination = memoryCoordination()
  const context = (actor: Actor | null = admin): ServiceContext => asTestContext({
    db: test.db, log, trace, actor, via: 'api', leases: coordination.leases
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await test.owner.insert(tables.teamMembers).values({ id: admin.id, email: 'ann@example.org', name: 'Ann', role: 'admin' })
  })
  afterEach(async () => {
    provideManualBackup(null)
    await test.drop()
  })

  it('asks for a backup once, audited, and refuses an editor, an instance with no target and a second asking', async () => {
    await expect(requestBackupNow(context(editor), { enabled: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(requestBackupNow(context(), { enabled: false })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await isBackupBusy(test)).toBe(false)

    await requestBackupNow(context(), { enabled: true })
    expect(await isBackupBusy(test)).toBe(true)
    await expect(requestBackupNow(context(), { enabled: true })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await test.owner.select().from(tables.queueOutbox).where(eq(tables.queueOutbox.queue, 'backups.manual'))).toHaveLength(1)
    const [entry] = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'backups.request'))
    expect(entry).toMatchObject({ summary: 'Asked for a backup now', actorName: 'Ann' })
  })

  it('refuses while a backup is running, and not once it is finished', async () => {
    const [run] = await test.owner.insert(tables.backupRuns).values({ kind: 'backup', startedAt: new Date() }).returning()
    expect(await isBackupBusy(test)).toBe(true)
    await expect(requestBackupNow(context(), { enabled: true })).rejects.toMatchObject({ code: 'CONFLICT' })
    await test.owner.update(tables.backupRuns).set({ outcome: 'ok', finishedAt: new Date() }).where(eq(tables.backupRuns.id, run!.id))
    await requestBackupNow(context(), { enabled: true })
  })

  it('has the worker take the backup as the system under the scheduled backup\'s lease, and wait while that lease is held', async () => {
    const queue = consumedQueues(() => context(system)).find(item => item.name === 'backups.manual')!
    const job = { id: '1', queue: 'backups.manual', payload: { data: {} }, attempt: 1, enqueuedAt: 0 }
    const ran: (string | null)[] = []
    let finish: () => void = () => {}
    provideManualBackup(async (ctx) => {
      ran.push(ctx.actor?.name ?? null)
      await new Promise<void>((resolve) => {
        finish = resolve
      })
    })
    await queue.handle(job, new AbortController().signal)
    expect(ran).toEqual(['queue.backups.manual'])
    // The lease is held while the backup runs: another job (or a scheduled run) finds it taken.
    await expect(queue.handle(job, new AbortController().signal)).rejects.toThrow('A backup is running')
    finish()
    await new Promise(resolve => setTimeout(resolve, 20))
    await queue.handle(job, new AbortController().signal)
    expect(ran).toHaveLength(2)
    finish()
  })
})

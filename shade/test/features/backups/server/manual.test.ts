import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { isBackupBusy, provideManualBackup, requestBackupNow } from '../../../../features/backups/server/manual.ts'
import { consumedQueues } from '../../../../features/queue/server/queue.ts'
import type { Actor } from '../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

describe.skipIf(!TEST_DATABASE_URL)('"Back up now" (decision 0035, step 3)', () => {
  let test: TestDatabase
  const admin: Actor = { id: '00000000-0000-4000-8000-0000000000a1', role: 'admin', name: 'Ann' }
  const editor: Actor = { id: '00000000-0000-4000-8000-0000000000b2', role: 'editor', name: 'Ed' }
  const system: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'queue.backups.manual' }
  const coordination = memoryCoordination()
  const context = (actor: Actor | null = admin): ServiceContext => ({
    db: test.db, log, trace, actor, via: 'api', files: undefined as never, rebuild: { request: () => {}, flush: async () => {} }, hooks: noopHooks, leases: coordination.leases
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await test.db.insert(tables.teamMembers).values({ id: admin.id, email: 'ann@example.org', name: 'Ann', role: 'admin' })
  })
  afterEach(async () => {
    provideManualBackup(null)
    await test.drop()
  })

  it('asks for a backup once, audited, and refuses an editor, an instance with no target and a second asking', async () => {
    await expect(requestBackupNow(context(editor), { enabled: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(requestBackupNow(context(), { enabled: false })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await isBackupBusy(test.db)).toBe(false)

    await requestBackupNow(context(), { enabled: true })
    expect(await isBackupBusy(test.db)).toBe(true)
    await expect(requestBackupNow(context(), { enabled: true })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await test.db.select().from(tables.queueOutbox).where(eq(tables.queueOutbox.queue, 'backups.manual'))).toHaveLength(1)
    const [entry] = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'backups.request'))
    expect(entry).toMatchObject({ summary: 'Asked for a backup now', actorName: 'Ann' })
  })

  it('refuses while a backup is running, and not once it is finished', async () => {
    const [run] = await test.db.insert(tables.backupRuns).values({ kind: 'backup', startedAt: new Date() }).returning()
    expect(await isBackupBusy(test.db)).toBe(true)
    await expect(requestBackupNow(context(), { enabled: true })).rejects.toMatchObject({ code: 'CONFLICT' })
    await test.db.update(tables.backupRuns).set({ outcome: 'ok', finishedAt: new Date() }).where(eq(tables.backupRuns.id, run!.id))
    await requestBackupNow(context(), { enabled: true })
  })

  it('has the worker take the backup as the system under the scheduled backup\'s lease, and wait while that lease is held', async () => {
    const queue = consumedQueues(() => context(system)).find(item => item.name === 'backups.manual')!
    const job = { id: '1', queue: 'backups.manual', payload: { outbox: 'x', data: {} }, attempt: 1, enqueuedAt: 0 }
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

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import type { ProcessStatusChange } from '../../../../kernel/processes/supervisor.ts'
import * as tables from '../../../../exports/tables.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { listProcessStatus, processHealthOf, processRestartRequests, purgeProcessStatus, recordProcessStatus, requestProcessRestart, touchProcessStatus } from '../../../../features/plugin-manager/server/process-status.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * Plugins' processes as the workers run them (`plugin_process_status`, decision 0010 point 16; plugin platform design
 * §4.4, §5 item 5): written per worker with errors scrubbed, listed for `plugins.read`, restarted for `plugins.manage`
 * through the `plugins` message, and purged a day after a worker is gone.
 */

describe.skipIf(!TEST_DATABASE_URL)('process status (decision 0010 point 16)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(tables.pluginProcessStatus)
    await test.db.delete(tables.auditLog)
  })

  const coordination = memoryCoordination()
  const as = (role: 'admin' | 'editor' | null = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: role ? { id: SYSTEM_ACTOR_ID, role, name: 'CLI' } : null,
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    messages: coordination.messages
  })

  const now = Date.now()
  const change = (values: Partial<ProcessStatusChange> = {}): ProcessStatusChange => ({
    plugin: 'readme-cards',
    process: 'presence',
    holder: 'worker-a',
    mode: 'singleton',
    status: 'running',
    restarts: 0,
    lastError: null,
    lastErrorAt: null,
    startedAt: now,
    note: null,
    connections: [],
    at: now,
    ...values
  })

  it('writes each worker\'s status of a process, with its last error scrubbed and cut to 500 characters', async () => {
    await recordProcessStatus(test.db, change({ status: 'starting' }))
    await recordProcessStatus(test.db, change({ holder: 'worker-b', status: 'stopped', note: 'standby on worker-a' }))
    // A crash whose message carries a token, an address and a key: none of it is kept.
    const error = `Discord refused Bearer abcdefghijklmnopqrstuvwxyz0123456789 for ops@example.com at 10.1.2.3 with sk_live_${'a'.repeat(24)} ${'x'.repeat(600)}`
    await recordProcessStatus(test.db, change({ status: 'backoff', restarts: 1, lastError: error, lastErrorAt: now }))
    const rows = await listProcessStatus(as())
    expect(rows.map(row => [row.holder, row.status, row.restarts, row.note])).toEqual([
      ['worker-a', 'backoff', 1, null],
      ['worker-b', 'stopped', 0, 'standby on worker-a']
    ])
    const [first] = rows
    expect(first?.lastError).toHaveLength(500)
    expect(first?.lastError).toMatch(/^Discord refused Bearer \[token\] for \[email\] at \[ip\] with \[token\] x+$/)
    expect(first).toMatchObject({ mode: 'singleton', seen: true, lastErrorAt: new Date(now).toISOString(), startedAt: new Date(now).toISOString() })
    // One plugin's only.
    await recordProcessStatus(test.db, change({ plugin: 'other', process: 'sync', mode: 'per-instance' }))
    expect((await listProcessStatus(as(), 'other')).map(row => row.process)).toEqual(['sync'])
    // Its measured health (decision 0010 point 23): a process in backoff or failed counts as unhealthy.
    expect(await processHealthOf(test.db, 'readme-cards')).toEqual([
      { process: 'presence', status: 'backoff', restarts: 1, healthy: false },
      { process: 'presence', status: 'stopped', restarts: 0, healthy: true }
    ])
  })

  it('keeps the connections of a process with the status, their errors scrubbed (decision 0010 point 28.4)', async () => {
    const connections = [{ kind: 'websocket' as const, target: 'wss://feed.example.test', state: 'reconnecting' as const, reconnects: 2, lastError: 'wss://feed.example.test could not be reached for ops@example.com at 10.1.2.3' }]
    await recordProcessStatus(test.db, change({ connections }))
    const [row] = await listProcessStatus(as())
    expect(row?.connections).toEqual([{ ...connections[0], lastError: 'wss://feed.example.test could not be reached for [email] at [ip]' }])
    await recordProcessStatus(test.db, change({ status: 'stopped' }))
    expect((await listProcessStatus(as()))[0]?.connections).toEqual([])
  })

  it('lists processes for plugins.read and restarts one for plugins.manage only, on every worker, through the plugins message', async () => {
    await recordProcessStatus(test.db, change({ status: 'failed', restarts: 11, lastError: 'boom', lastErrorAt: now }))
    await recordProcessStatus(test.db, change({ holder: 'worker-b', status: 'stopped', note: 'standby on worker-a' }))
    await expect(listProcessStatus(as(null))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(listProcessStatus(as('editor'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(requestProcessRestart(as('editor'), 'readme-cards', 'presence')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(requestProcessRestart(as(), 'readme-cards', 'nothing')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await processRestartRequests(test.db)).toEqual(new Map())

    const heard: string[] = []
    const unsubscribe = await coordination.messages.subscribe('plugins', message => heard.push(message.kind))
    await requestProcessRestart(as(), 'readme-cards', 'presence')
    // Asked for in Postgres, on every worker's row; the message only says "re-read".
    const requests = await processRestartRequests(test.db)
    expect([...requests.keys()]).toEqual(['readme-cards:presence'])
    expect(requests.get('readme-cards:presence')).toBeGreaterThan(now - 60_000)
    const rows = await test.db.select().from(tables.pluginProcessStatus)
    expect(rows.every(row => row.restartRequestedAt !== null)).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(heard).toEqual(['process-restart'])
    const [audit] = await test.db.select().from(tables.auditLog)
    expect(audit).toMatchObject({ action: 'plugins.process-restart', targetType: 'plugin', targetId: 'readme-cards', meta: { process: 'presence', workers: 2 } })
    await unsubscribe()
  })

  it('deletes the rows of workers not seen for a day, and keeps those their worker still touches', async () => {
    const dayAgo = now - 86_400_000 - 1_000
    await recordProcessStatus(test.db, change({ holder: 'gone', at: dayAgo }))
    await recordProcessStatus(test.db, change({ holder: 'quiet', at: dayAgo }))
    await recordProcessStatus(test.db, change({ holder: 'busy' }))
    // A process running for days changes nothing, but its worker touches its rows every minute.
    await touchProcessStatus(test.db, 'quiet', new Date(now))
    expect(await purgeProcessStatus(test.db, new Date(now))).toBe(1)
    expect((await listProcessStatus(as(), undefined, new Date(now))).map(row => row.holder).sort()).toEqual(['busy', 'quiet'])
    // A worker that stopped touching its rows shows as not seen.
    expect((await listProcessStatus(as(), undefined, new Date(now + 10 * 60_000))).every(row => !row.seen)).toBe(true)
  })
})

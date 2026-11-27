import { describe, expect, it } from 'vitest'
import { conflict } from '@shadestack/core/services'
import type { QueueReport } from '@shadestack/core/services'
import { runQueue, type QueueDeps } from '../../src/console/queue.ts'

/* `node console/queue.mjs`: the queue's jobs for an operator or Shade Desk, and a failed event delivery sent again. */

const NOW = new Date('2026-11-27T12:00:00Z')
const REPORT: QueueReport = {
  since: '2026-11-20T12:00:00.000Z',
  queues: [{ queue: 'webhooks.deliver', waiting: 2, inFlight: 1, failed: 1, finished: 40 }],
  failed: [{ id: 'job-1', queue: 'webhooks.deliver', attempts: 5, error: 'refused with token sk_live_secret_1', failedAt: '2026-11-27T10:00:00.000Z', runAgain: true }]
}

const run = async (argv: string[], overrides: Partial<QueueDeps> = {}) => {
  const out: string[] = []
  const err: string[] = []
  const asked: { since: Date, limit: number }[] = []
  const ranAgain: string[] = []
  const deps: QueueDeps = {
    report: async (options) => {
      asked.push(options)
      return REPORT
    },
    runAgain: async (id) => {
      ranAgain.push(id)
    },
    now: () => NOW,
    secrets: ['sk_live_secret_1'],
    out: line => out.push(line),
    err: line => err.push(line),
    ...overrides
  }
  return { code: await runQueue(argv, deps), out, err, asked, ranAgain }
}

describe('queue', () => {
  it('reports the last 7 days and the newest 50 failed jobs by default, with secrets hidden', async () => {
    const { code, out, asked } = await run(['--json'])
    expect(code).toBe(0)
    expect(asked).toEqual([{ since: new Date('2026-11-20T12:00:00Z'), limit: 50 }])
    expect(JSON.parse(out[0]!)).toEqual({ ...REPORT, failed: [{ ...REPORT.failed[0], error: 'refused with token ***' }] })
  })

  it('takes the days and the limit, within bounds', async () => {
    expect((await run(['--days', '1', '--limit', '5'])).asked).toEqual([{ since: new Date('2026-11-26T12:00:00Z'), limit: 5 }])
    expect((await run(['--days', '31'])).code).toBe(1)
    expect((await run(['--limit', '0'])).code).toBe(1)
    expect((await run(['--days', 'two'])).code).toBe(1)
  })

  it('prints one line per queue and per failed job', async () => {
    const { out } = await run([])
    expect(out).toEqual([
      'webhooks.deliver: 2 waiting, 1 in flight, 1 failed, 40 finished',
      'failed   job-1 webhooks.deliver at 2026-11-27T10:00:00.000Z after 5 tries (can run again): refused with token ***'
    ])
  })

  it('runs a failed event delivery again', async () => {
    const { code, out, ranAgain } = await run(['--run-again', 'job-1', '--json'])
    expect(code).toBe(0)
    expect(ranAgain).toEqual(['job-1'])
    expect(out).toEqual(['{"ok":true,"id":"job-1"}'])
  })

  it('says why a job cannot run again', async () => {
    const { code, out } = await run(['--run-again', 'job-2', '--json'], {
      runAgain: async () => {
        throw conflict({ key: 'events.errors.notFailed' }, 'This delivery did not give up, or was sent again already')
      }
    })
    expect(code).toBe(1)
    expect(JSON.parse(out[0]!)).toEqual({ ok: false, message: expect.stringContaining('This delivery did not give up') })
  })

  it('refuses the report\'s options with --run-again, and a wrong usage', async () => {
    expect((await run(['--run-again', 'job-1', '--days', '2'])).code).toBe(1)
    expect((await run(['--what'])).code).toBe(1)
  })
})

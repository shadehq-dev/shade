import { describe, expect, it } from 'vitest'
import type { PendingMigrations } from '@shadestack/core/upgrades'
import { readStatus, runStatus, statusLines, type StatusDeps } from '../../src/console/status.ts'

const NOW = Date.parse('2026-11-26T12:00:00Z')

/** An instance that is ready: every part answers, nothing pending, a heartbeat 5 seconds ago. */
const ready = (parts: Partial<StatusDeps> = {}): StatusDeps => ({
  database: async () => {},
  pending: async (): Promise<PendingMigrations> => ({ core: [], modules: {} }),
  modules: async () => ({ loaded: ['shop'], leftOut: [], migrations: [{ name: 'shop', folder: '/modules/shop/migrations' }] }),
  heartbeat: async () => ({ worker: 'worker-1', at: NOW - 5000 }),
  now: () => NOW,
  out: () => {},
  ...parts
})

/** The shop module's migration pending, once the modules' folders are asked about. */
const shopPending = (modules: readonly unknown[]): PendingMigrations => ({ core: [], modules: modules.length ? { shop: ['0002_stock'] } : {} })

describe('the status report', () => {
  it('is ok when every part is', async () => {
    expect(await readStatus(ready())).toEqual({
      ok: true,
      database: { ok: true, message: 'The database answered.' },
      migrations: { ok: true, core: [], modules: {} },
      worker: { ok: true, lastSeenAt: '2026-11-26T11:59:55.000Z', worker: 'worker-1' },
      modules: { ok: true, loaded: ['shop'], leftOut: [] }
    })
  })

  it('reads the modules\' pending migrations from where the loaded modules keep them', async () => {
    const asked: string[][] = []
    const report = await readStatus(ready({
      pending: async (modules) => {
        asked.push(modules.map(module => module.name))
        return shopPending(modules)
      }
    }))
    expect(asked).toEqual([[], ['shop']])
    expect(report).toMatchObject({ ok: false, migrations: { ok: false, core: [], modules: { shop: ['0002_stock'] } } })
  })

  it('does not load the modules while core\'s migrations are pending', async () => {
    let loaded = false
    const report = await readStatus(ready({
      pending: async () => ({ core: ['0001_a'], modules: {} }),
      modules: async () => {
        loaded = true
        return { loaded: [], leftOut: [], migrations: [] }
      }
    }))
    expect(loaded).toBe(false)
    expect(report).toMatchObject({ ok: false, migrations: { ok: false, core: ['0001_a'] }, modules: { ok: false, message: 'Not read: core\'s migrations are pending.' } })
  })

  it('says why the database did not answer, and reads nothing that needs it', async () => {
    const report = await readStatus(ready({
      database: async () => {
        throw new Error('Cannot reach the database at localhost:5432/shade: refused')
      }
    }))
    expect(report).toMatchObject({
      ok: false,
      database: { ok: false, message: 'Cannot reach the database at localhost:5432/shade: refused' },
      migrations: { ok: false, message: 'Not read: the database did not answer.' },
      modules: { ok: false, message: 'Not read: the database did not answer.' },
      worker: { ok: true }
    })
  })

  it('names the modules left out', async () => {
    const report = await readStatus(ready({ modules: async () => ({ loaded: [], leftOut: ['shop'], migrations: [] }) }))
    expect(report.modules).toEqual({ ok: false, loaded: [], leftOut: ['shop'] })
  })

  it('says the worker is not running without a heartbeat in two minutes, and why Redis did not answer', async () => {
    expect((await readStatus(ready({ heartbeat: async () => ({ worker: 'worker-1', at: NOW - 3 * 60_000 }) }))).worker)
      .toEqual({ ok: false, lastSeenAt: '2026-11-26T11:57:00.000Z', worker: 'worker-1' })
    expect((await readStatus(ready({ heartbeat: async () => null }))).worker).toEqual({ ok: false, lastSeenAt: null, worker: null })
    expect((await readStatus(ready({
      heartbeat: async () => {
        throw new Error('Cannot reach Redis at localhost:6379: refused')
      }
    }))).worker).toEqual({ ok: false, message: 'Cannot reach Redis at localhost:6379: refused' })
  })

  it('reads as one line per part', async () => {
    const report = await readStatus(ready({ pending: async modules => shopPending(modules) }))
    expect(statusLines(report, NOW)).toEqual([
      'database   ok     The database answered.',
      'migrations failed 1 pending (shop: 0002_stock)',
      'worker     ok     Last heartbeat 5 seconds ago, from worker-1.',
      'modules    ok     Loaded: shop.'
    ])
  })
})

describe('the status command', () => {
  const run = async (argv: string[], parts: Partial<StatusDeps> = {}) => {
    const out: string[] = []
    const err: string[] = []
    const code = await runStatus(argv, { ...ready(parts), out: line => void out.push(line), err: line => void err.push(line) })
    return { code, out, err }
  }

  it('prints one JSON object with --json, and exits 1 while a part is not ok', async () => {
    const fine = await run(['--json'])
    expect(fine.code).toBe(0)
    expect(fine.out).toHaveLength(1)
    expect(JSON.parse(fine.out[0]!)).toMatchObject({ ok: true })

    const waiting = await run(['--json'], { heartbeat: async () => null })
    expect(waiting.code).toBe(1)
    expect(JSON.parse(waiting.out[0]!)).toMatchObject({ ok: false, worker: { ok: false } })
  })

  it('prints lines without --json, and refuses other arguments', async () => {
    expect((await run([])).out).toHaveLength(4)
    const wrong = await run(['--watch'])
    expect(wrong.code).toBe(1)
    expect(wrong.out).toEqual([])
    expect(wrong.err[0]).toMatch(/usage: status/)
  })
})

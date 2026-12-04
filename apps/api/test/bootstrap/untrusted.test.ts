import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Runtime } from '../../src/bootstrap/runtime.ts'
import { createUntrustedSync } from '../../src/bootstrap/untrusted.ts'

/* Postgres and the sandbox's processes are replaced; the sync's own logic (the order, the exclusion loop) is real. */
interface Row { name: string, code: string }
const fake = vi.hoisted(() => ({
  version: vi.fn<() => Promise<string>>(),
  rows: vi.fn<() => Promise<Row[]>>(),
  refreshSwitch: vi.fn<() => Promise<void>>(),
  setUntrusted: vi.fn<(plugins: readonly { name: string }[]) => void>(),
  isOn: vi.fn<(name: string) => boolean>(),
  sync: vi.fn<(plugins: Row[]) => Promise<{ queuedMs: number, stopMs: number, startMs: Record<string, number> }>>(),
  close: vi.fn<() => Promise<void>>()
}))

vi.mock('@shadestack/core/services', async importOriginal => ({
  ...await importOriginal<typeof import('@shadestack/core/services')>(),
  untrustedModulesVersion: fake.version,
  listUntrustedModuleRows: fake.rows,
  untrustedModuleOf: (row: Row) => ({ name: row.name }),
  refreshInstalledModuleSwitch: fake.refreshSwitch,
  stopUntrustedModule: vi.fn()
}))
vi.mock('@shadestack/core/installed', async importOriginal => ({
  ...await importOriginal<typeof import('@shadestack/core/installed')>(),
  setUntrustedModules: fake.setUntrusted,
  isInstalledModuleOn: fake.isOn
}))
vi.mock('../../src/http/context.ts', () => ({ baseContext: () => ({}) }))
vi.mock('../../src/sandbox/host.ts', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/sandbox/host.ts')>(),
  SandboxHost: class {
    sync = fake.sync
    close = fake.close
  }
}))

const row = (name: string): Row => ({ name, code: `code of ${name}` })

describe('createUntrustedSync', () => {
  const reportError = vi.fn<(report: { source: string, plugin?: string }) => Promise<void>>()
  const runtime = { config: { SANDBOX_MEMORY_MB: 128, SANDBOX_CPU_PERCENT: 50 }, db: {}, reportError } as unknown as Runtime
  const create = () => createUntrustedSync(() => runtime, async () => {})
  /** The modules the last `setUntrustedModules` got. */
  const lastSet = () => fake.setUntrusted.mock.lastCall![0].map(plugin => plugin.name)

  beforeEach(() => {
    for (const mock of [...Object.values(fake), reportError]) mock.mockReset()
    fake.version.mockResolvedValue('1')
    fake.rows.mockResolvedValue([])
    fake.refreshSwitch.mockResolvedValue(undefined)
    fake.isOn.mockReturnValue(true)
    fake.sync.mockResolvedValue({ queuedMs: 0, stopMs: 0, startMs: {} })
    fake.close.mockResolvedValue(undefined)
    reportError.mockResolvedValue(undefined)
    // Like the real loader: a module whose name a trusted module has is refused.
    fake.setUntrusted.mockImplementation((plugins) => {
      const refused = plugins.find(plugin => plugin.name.startsWith('refused-'))
      if (refused) throw new Error(`Untrusted plugin "${refused.name}" has the name of a trusted plugin`)
    })
  })

  describe('the per-plugin exclusion loop', () => {
    it('leaves a plugin that cannot be loaded out and loads the others', async () => {
      fake.rows.mockResolvedValue([row('first'), row('refused-one'), row('last')])
      const sync = create()
      await sync.reload(undefined)
      expect(lastSet()).toEqual(['first', 'last'])
      expect(fake.sync).toHaveBeenCalledExactlyOnceWith([row('first'), row('last')])
    })

    it('reports the plugin that failed to the error log once, with its name', async () => {
      fake.rows.mockResolvedValue([row('first'), row('refused-two')])
      const sync = create()
      fake.version.mockResolvedValueOnce('1').mockResolvedValueOnce('2')
      await sync.reload(undefined)
      await sync.reload(undefined)
      // The version changed, so it was tried again: it is still reported only the first time.
      expect(fake.rows).toHaveBeenCalledTimes(2)
      expect(reportError).toHaveBeenCalledExactlyOnceWith({ source: 'package:refused-two', plugin: 'refused-two', error: expect.any(Error) })
    })

    it('keeps the plugins loaded before the failing one, each checked together with them', async () => {
      fake.rows.mockResolvedValue([row('a'), row('b'), row('refused-three'), row('c')])
      await create().reload(undefined)
      const tried = fake.setUntrusted.mock.calls.map(([plugins]) => plugins.map(plugin => plugin.name))
      expect(tried).toEqual([['a'], ['a', 'b'], ['a', 'b', 'refused-three'], ['a', 'b', 'c'], ['a', 'b', 'c']])
    })

    it('loads nothing when every plugin fails, and still syncs the sandbox', async () => {
      fake.rows.mockResolvedValue([row('refused-four')])
      await create().reload(undefined)
      expect(lastSet()).toEqual([])
      expect(fake.sync).toHaveBeenCalledExactlyOnceWith([])
    })
  })

  describe('reading', () => {
    it('reads the plugins again only when their version changed', async () => {
      fake.rows.mockResolvedValue([row('p')])
      const sync = create()
      await sync.reload(undefined)
      await sync.reload(undefined)
      expect(fake.rows).toHaveBeenCalledTimes(1)
      // The switch is read on every reload, and the sandbox brought in line.
      expect(fake.refreshSwitch).toHaveBeenCalledTimes(2)
      expect(fake.sync).toHaveBeenCalledTimes(2)
      fake.version.mockResolvedValue('2')
      await sync.reload(undefined)
      expect(fake.rows).toHaveBeenCalledTimes(2)
    })

    it('syncs only the plugins that are on', async () => {
      fake.rows.mockResolvedValue([row('on'), row('off')])
      fake.isOn.mockImplementation(name => name === 'on')
      await create().reload(undefined)
      expect(fake.sync).toHaveBeenCalledExactlyOnceWith([row('on')])
    })

    it('reports a sandbox that cannot sync, without failing the reload', async () => {
      fake.sync.mockRejectedValue(new Error('workerd would not start'))
      await expect(create().reload(undefined)).resolves.toBeUndefined()
      expect(reportError).toHaveBeenCalledExactlyOnceWith({ source: 'sandbox', error: expect.any(Error) })
    })
  })

  describe('one at a time', () => {
    it('reads for the second reload only after the first one has synced', async () => {
      const events: string[] = []
      let release!: () => void
      const gate = new Promise<void>(resolve => (release = resolve))
      fake.version.mockImplementation(async () => {
        events.push('read')
        return '1'
      })
      fake.sync.mockImplementationOnce(async () => {
        events.push('sync start')
        await gate
        events.push('sync end')
        return { queuedMs: 0, stopMs: 0, startMs: {} }
      })
      const sync = create()
      const first = sync.reload({ action: 'first' })
      const second = sync.reload({ action: 'second' })
      await vi.waitFor(() => expect(events).toContain('sync start'))
      // The second has not read, though it was asked for meanwhile.
      expect(events).toEqual(['read', 'sync start'])
      release()
      await Promise.all([first, second])
      expect(events).toEqual(['read', 'sync start', 'sync end', 'read'])
    })

    it('runs the reload after one that failed', async () => {
      fake.version.mockRejectedValueOnce(new Error('db down'))
      const sync = create()
      const failed = sync.reload(undefined)
      const next = sync.reload(undefined)
      await expect(failed).rejects.toThrow('db down')
      await expect(next).resolves.toBeUndefined()
      expect(fake.sync).toHaveBeenCalledTimes(1)
    })
  })

  describe('close', () => {
    it('does nothing when the sandbox never started', async () => {
      await create().close()
      expect(fake.close).not.toHaveBeenCalled()
    })

    it('stops the sandbox once it started', async () => {
      const sync = create()
      await sync.reload(undefined)
      await sync.close()
      expect(fake.close).toHaveBeenCalledTimes(1)
    })
  })

  describe('following (decision 0011 point 20)', () => {
    it('tells its listeners once the switches are read, before the sandbox syncs, and again after', async () => {
      const sync = create()
      const said: string[] = []
      fake.refreshSwitch.mockImplementation(async () => void said.push('switches read'))
      fake.sync.mockImplementation(async () => {
        said.push('sandbox synced')
        return { queuedMs: 0, stopMs: 0, startMs: {} }
      })
      const stop = sync.follow(stage => void said.push(stage))
      // A listener that throws is logged; the reload and the other listeners go on.
      sync.follow(() => {
        throw new Error('a broken listener')
      })
      await sync.reload(undefined)
      expect(said).toEqual(['switches read', 'switched', 'sandbox synced', 'synced'])
      // A sync that failed still tells it: what is on may run where the sandbox did start it.
      said.length = 0
      fake.sync.mockRejectedValueOnce(new Error('workerd did not start'))
      await sync.reload(undefined)
      expect(said).toEqual(['switches read', 'switched', 'synced'])
      stop()
      said.length = 0
      await sync.reload(undefined)
      expect(said).toEqual(['switches read', 'sandbox synced'])
    })
  })
})

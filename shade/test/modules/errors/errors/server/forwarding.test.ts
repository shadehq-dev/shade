import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase } from '../../../../../kernel/db/testing.ts'
import { configureLog, log } from '../../../../../kernel/log.ts'
import { loadModules, setUntrustedModules } from '../../../../../kernel/modules/loader.ts'
import { defineModule } from '../../../../../kernel/modules/define.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import type { ErrorReporter, ReportedError } from '../../../../../kernel/ports.ts'
import { trace } from '../../../../../kernel/trace.ts'
import '../../../../../exports/manifest-parts.ts'
import { ERROR_SEND_TIMEOUT_MS, registerErrorForwarder, reportOutside, resetErrorForwardingWarnings, unregisterErrorForwarder, type ErrorForwardAnswer } from '../../../../../modules/errors/errors/server/forwarding.ts'
import { recordError } from '../../../../../modules/errors/errors/server/errors.ts'
import type { ErrorGroup } from '../../../../../modules/errors/errors/shared/errors.ts'
import { asTestContext } from '../../../../../test/testing/context.ts'

const group = (over: Partial<ErrorGroup> = {}): ErrorGroup => ({
  id: 'g1', source: 'api', level: 'error', plugin: null, scope: null, reported: 'server', name: 'TypeError', message: 'boom', stack: null,
  requestId: 'req-1', method: null, path: null, version: '0.1.0', release: null, count: 1,
  firstSeenAt: '2026-11-11T10:00:00.000Z', lastSeenAt: '2026-11-11T10:00:00.000Z', resolvedAt: null, reopenedAt: null, daily: [],
  ...over
})

const context = (errorReporter?: ErrorReporter): ServiceContext => asTestContext({
  db: {} as never, log, trace, actor: null, via: 'api', files: undefined as never,
  rebuild: { request: () => {}, flush: async () => {} },
  ...(errorReporter ? { errorReporter } : {})
})

/** Lets the unawaited send finish. */
const settle = () => vi.advanceTimersByTimeAsync(0)

describe('sending a stored error out (decision 0018 point 11.5)', () => {
  let sent: ReportedError[]
  let lines: string[]
  let port: ErrorReporter
  let reset: () => void
  beforeEach(() => {
    vi.useFakeTimers()
    sent = []
    lines = []
    port = {
      browserErrors: false,
      send: async (error) => {
        sent.push(error)
      }
    }
    reset = configureLog({ write: line => lines.push(line) })
    resetErrorForwardingWarnings()
    setInstalledModuleSwitch([], [])
  })
  afterEach(() => {
    reset()
    unregisterErrorForwarder('forwarder')
    setInstalledModuleSwitch([], [])
    vi.useRealTimers()
  })

  const forwarder = (answer: () => Promise<ErrorForwardAnswer>) => {
    const calls: ReportedError[] = []
    registerErrorForwarder('forwarder', async (_ctx, error) => {
      calls.push(error)
      return answer()
    })
    return calls
  }

  it('sends nothing without a port, and nothing without a DSN', async () => {
    reportOutside(context(), group(), 'new')
    reportOutside(context({ browserErrors: true }), group(), 'new')
    await settle()
    expect(sent).toEqual([])
  })

  it('sends the group\'s scrubbed fields through the port, once', async () => {
    reportOutside(context(port), group({ stack: 'TypeError: boom\n    at f (/app/x.js:1:2)', plugin: 'notes', source: 'package:notes', count: 9 }), 'repeat')
    await settle()
    expect(sent).toEqual([{
      groupId: 'g1', source: 'package:notes', level: 'error', plugin: 'notes', name: 'TypeError', message: 'boom',
      stack: 'TypeError: boom\n    at f (/app/x.js:1:2)', requestId: 'req-1', version: '0.1.0', release: null, reported: 'server', occurrence: 'repeat'
    }])
  })

  it('sends browser errors only when the operator allowed them, through the module as well', async () => {
    const calls = forwarder(async () => 'sent')
    reportOutside(context(port), group({ reported: 'browser', source: 'site' }), 'new')
    await settle()
    expect(sent).toEqual([])
    expect(calls).toEqual([])
    reportOutside(context({ ...port, browserErrors: true }), group({ reported: 'browser', source: 'site' }), 'new')
    await settle()
    expect(calls).toHaveLength(1)
    expect(sent).toEqual([])
  })

  it('leaves the port alone when the forwarding plugin sent it', async () => {
    const calls = forwarder(async () => 'sent')
    reportOutside(context(port), group(), 'new')
    await settle()
    expect(calls).toHaveLength(1)
    expect(sent).toEqual([])
  })

  it('sends it through the port when the module declines, throws or times out, once each', async () => {
    let answer: () => Promise<ErrorForwardAnswer> = async () => 'declined'
    const calls = forwarder(() => answer())
    reportOutside(context(port), group({ id: 'declined' }), 'new')
    await settle()
    answer = async () => {
      throw new Error('boom')
    }
    reportOutside(context(port), group({ id: 'thrown' }), 'new')
    await settle()
    answer = () => new Promise(() => {})
    reportOutside(context(port), group({ id: 'slow' }), 'new')
    await vi.advanceTimersByTimeAsync(ERROR_SEND_TIMEOUT_MS + 1)
    expect(calls.map(call => call.groupId)).toEqual(['declined', 'thrown', 'slow'])
    expect(sent.map(error => error.groupId)).toEqual(['declined', 'thrown', 'slow'])
  })

  it('leaves the port alone when the module keeps the error in the instance (amended 17 November 2026)', async () => {
    const calls = forwarder(async () => 'kept')
    reportOutside(context({ ...port, browserErrors: true }), group({ reported: 'browser', source: 'site' }), 'new')
    reportOutside(context(port), group({ id: 'sampled-out' }), 'repeat')
    await settle()
    expect(calls).toHaveLength(2)
    expect(sent).toEqual([])
  })

  it('answers other than "sent" or "kept" count as declined', async () => {
    forwarder(async () => 'yes' as never)
    reportOutside(context(port), group(), 'new')
    await settle()
    expect(sent).toHaveLength(1)
  })

  it('sends through the port when the module is off or was never loaded', async () => {
    const calls = forwarder(async () => 'sent')
    setInstalledModuleSwitch(['forwarder'], [])
    reportOutside(context(port), group(), 'new')
    await settle()
    expect(calls).toEqual([])
    expect(sent).toHaveLength(1)
    unregisterErrorForwarder('forwarder')
    setInstalledModuleSwitch(['forwarder'], ['forwarder'])
    reportOutside(context(port), group(), 'new')
    await settle()
    expect(sent).toHaveLength(2)
  })

  it('sends nothing when the module declines and no DSN is set', async () => {
    const calls = forwarder(async () => 'declined')
    reportOutside(context({ browserErrors: false }), group(), 'new')
    await settle()
    expect(calls).toHaveLength(1)
    expect(sent).toEqual([])
  })

  it('logs a failing or slow send once and drops it', async () => {
    port = { browserErrors: false, send: () => new Promise(() => {}) }
    for (const id of ['a', 'b']) reportOutside(context(port), group({ id }), 'new')
    await vi.advanceTimersByTimeAsync(ERROR_SEND_TIMEOUT_MS + 1)
    port = {
      browserErrors: false,
      send: async () => {
        throw new Error('refused')
      }
    }
    reportOutside(context(port), group({ id: 'c' }), 'new')
    await settle()
    const warned = lines.map(line => JSON.parse(line) as { level: string, msg: string }).filter(line => line.level === 'warn')
    expect(warned).toHaveLength(1)
    expect(warned[0]!.msg).toContain('could not send an error')
  })
})

describe('the manifest part errorForwarding', () => {
  afterEach(() => {
    unregisterErrorForwarder('fwd-a')
  })
  const forwarding = { forward: async (): Promise<ErrorForwardAnswer> => 'declined' }

  it('refuses two plugins that forward errors', async () => {
    const plugins = [defineModule({ name: 'fwd-a', version: '1.0.0', description: 'x', errorForwarding: forwarding }), defineModule({ name: 'fwd-b', version: '1.0.0', description: 'x', errorForwarding: forwarding })]
    await expect(loadModules(plugins, { db: {} as never, migrate: false })).rejects.toThrow('Only one module may forward errors, these do: fwd-a, fwd-b')
  })

  it('refuses an untrusted module as a forwarder', () => {
    expect(() => setUntrustedModules([defineModule({ name: 'fwd-c', version: '1.0.0', description: 'x', errorForwarding: forwarding })])).toThrow('an untrusted module may not have errorForwarding')
    setUntrustedModules([])
  })

  it('registers one trusted module\'s forwarder, and forgets it when the catalog loads again', async () => {
    const calls: string[] = []
    const plugin = defineModule({ name: 'fwd-a', version: '1.0.0', description: 'x', errorForwarding: {
      forward: async () => {
        calls.push('a')
        return 'sent'
      }
    } })
    await loadModules([plugin], { db: {} as never, migrate: false })
    const port: ErrorReporter = { browserErrors: false, send: async () => {
      calls.push('port')
    }
    }
    reportOutside(context(port), group(), 'new')
    await Promise.resolve()
    await new Promise(resolve => setImmediate(resolve))
    expect(calls).toEqual(['a'])
    await loadModules([], { db: {} as never, migrate: false })
    reportOutside(context(port), group(), 'new')
    await new Promise(resolve => setImmediate(resolve))
    expect(calls).toEqual(['a', 'port'])
  })
})

describe('recordError and the port', () => {
  it('sends the stored, scrubbed error and returns at once, even when the send hangs', async () => {
    const test = await createTestDatabase()
    try {
      const sent: ReportedError[] = []
      let hang = false
      const port: ErrorReporter = { browserErrors: false, send: async (error) => {
        sent.push(error)
        if (hang) await new Promise(() => {})
      }
      }
      const ctx = { ...context(port), db: test.db }
      await recordError(ctx, { source: 'api', error: new Error('Cannot send to ada@example.org from 192.168.1.20 with ?token=abc123') })
      await new Promise(resolve => setImmediate(resolve))
      expect(sent).toHaveLength(1)
      expect(JSON.stringify(sent[0])).not.toMatch(/ada@example\.org|192\.168\.1\.20|abc123/)
      hang = true
      await expect(recordError(ctx, { source: 'api', error: new Error('another') })).resolves.toMatchObject({ message: 'another' })
    } finally {
      await test.drop()
    }
  })
})

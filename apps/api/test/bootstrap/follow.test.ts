import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Follower } from '@shadestack/core/services'
import { manualClock, memoryCoordination, SAFETY_REREAD_MS, type ManualClock, type MemoryCoordination } from '@shadestack/core/testing'
import { followChanges, UNTRUSTED_SWITCH_REREAD_MS } from '../../src/bootstrap/follow.ts'
import type { Runtime } from '../../src/bootstrap/runtime.ts'
import { captureLog } from '../testing/log.ts'

/* What each follower re-reads is Postgres' business: the re-reads are replaced, the followers and the clock are real. */
const reads = vi.hoisted(() => ({
  untrustedSwitchState: vi.fn<(db: unknown) => Promise<string>>(),
  refreshModuleSwitch: vi.fn<(db: unknown) => Promise<void>>(),
  refreshMaintenance: vi.fn<(ctx: unknown) => Promise<void>>(),
  loadCustomRoles: vi.fn<(ctx: unknown) => Promise<void>>(),
  forgetOpenBreakers: vi.fn<() => void>(),
  settleContentClears: vi.fn<(cache: unknown) => Promise<void>>()
}))
vi.mock('@shadestack/core/services', async importOriginal => ({ ...await importOriginal<typeof import('@shadestack/core/services')>(), ...reads }))

describe('followChanges', () => {
  const db = { name: 'db' }
  let clock: ManualClock
  let ports: MemoryCoordination
  let reload: ReturnType<typeof vi.fn<(cause: { action: string }) => Promise<void>>>
  let forgetAddresses: ReturnType<typeof vi.fn<() => void>>
  let followers: Follower[]

  beforeEach(() => {
    clock = manualClock()
    ports = memoryCoordination(clock)
    reload = vi.fn(async () => {})
    forgetAddresses = vi.fn()
    followers = []
    reads.untrustedSwitchState.mockReset().mockResolvedValue('state-1')
    reads.refreshModuleSwitch.mockReset().mockResolvedValue(undefined)
    reads.refreshMaintenance.mockReset().mockResolvedValue(undefined)
    reads.loadCustomRoles.mockReset().mockResolvedValue(undefined)
    reads.forgetOpenBreakers.mockReset()
    reads.settleContentClears.mockReset().mockResolvedValue(undefined)
  })
  afterEach(async () => {
    await Promise.all(followers.map(follower => follower.stop()))
  })

  const everything = () => [...Object.values(reads), reload, forgetAddresses]

  /** Starts the followers on the memory ports and waits until they are subscribed. */
  async function begin(): Promise<void> {
    const runtime = { db, redis: { ports }, reloadUntrustedModules: reload } as unknown as Runtime
    followers = await followChanges(runtime, { clock, forgetAddresses })
    await Promise.all(followers.map(follower => follower.ready))
    await clock.advance(0)
  }

  /** Starts the followers and forgets the re-read they make on subscribing. */
  async function start(): Promise<void> {
    await begin()
    for (const mock of everything()) mock.mockClear()
  }

  /** Publishes on `channel` and lets the followers react. */
  async function announce(channel: Parameters<MemoryCoordination['messages']['publish']>[0]): Promise<void> {
    await ports.messages.publish(channel, { kind: 'changed' })
    await clock.advance(0)
  }

  it('makes one follower per concern', async () => {
    await start()
    expect(followers).toHaveLength(8)
  })

  it('re-reads once on subscribing, for what changed between its own read and the subscription', async () => {
    await begin()
    expect(reads.refreshModuleSwitch).toHaveBeenCalledTimes(1)
    expect(reads.refreshMaintenance).toHaveBeenCalledTimes(1)
    expect(reads.loadCustomRoles).toHaveBeenCalledTimes(1)
    expect(reload).toHaveBeenCalledWith({ action: 're-reading the plugins once subscribed to their messages' })
  })

  describe('on a message', () => {
    it('reloads the untrusted plugins on the plugins channel, and forgets the addresses', async () => {
      await start()
      await announce('packages')
      expect(reload).toHaveBeenCalledTimes(1)
      expect(reload).toHaveBeenCalledWith({ action: 're-reading the plugins for a packages message (changed)' })
      expect(forgetAddresses).toHaveBeenCalledTimes(1)
      expect(reads.refreshModuleSwitch).not.toHaveBeenCalled()
      expect(reads.loadCustomRoles).not.toHaveBeenCalled()
    })

    it('reloads the untrusted plugins on the sandbox channel without forgetting the addresses', async () => {
      await start()
      await announce('sandbox')
      expect(reload).toHaveBeenCalledWith({ action: 're-reading the plugins for a sandbox message (changed)' })
      expect(forgetAddresses).not.toHaveBeenCalled()
    })

    it('re-reads the module switch on the features channel only', async () => {
      await start()
      await announce('modules')
      expect(reads.refreshModuleSwitch).toHaveBeenCalledExactlyOnceWith(db)
      expect(reload).not.toHaveBeenCalled()
      expect(reads.refreshMaintenance).not.toHaveBeenCalled()
    })

    it('re-reads maintenance mode on the maintenance channel', async () => {
      await start()
      await announce('maintenance')
      expect(reads.refreshMaintenance).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ db }))
      expect(reads.refreshModuleSwitch).not.toHaveBeenCalled()
    })

    it('forgets the open breakers on the breakers channel', async () => {
      await start()
      await announce('breakers')
      expect(reads.forgetOpenBreakers).toHaveBeenCalledTimes(1)
      expect(reads.loadCustomRoles).not.toHaveBeenCalled()
    })

    it('re-reads the custom roles on the roles channel', async () => {
      await start()
      await announce('roles')
      expect(reads.loadCustomRoles).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ db }))
      expect(reads.forgetOpenBreakers).not.toHaveBeenCalled()
    })

    it('only forgets the addresses on the site channel', async () => {
      await start()
      await announce('site')
      expect(forgetAddresses).toHaveBeenCalledTimes(1)
      expect(reload).not.toHaveBeenCalled()
      expect(reads.refreshModuleSwitch).not.toHaveBeenCalled()
    })

    it('ignores a channel nobody follows', async () => {
      await start()
      await announce('realtime:orders')
      expect(forgetAddresses).not.toHaveBeenCalled()
      expect(reload).not.toHaveBeenCalled()
    })
  })

  it('re-reads everything after Redis comes back', async () => {
    await start()
    ports.reconnect()
    await clock.advance(0)
    expect(reload).toHaveBeenCalledWith({ action: 're-reading the plugins after Redis came back' })
    expect(reads.refreshModuleSwitch).toHaveBeenCalled()
    expect(reads.refreshMaintenance).toHaveBeenCalled()
    expect(reads.loadCustomRoles).toHaveBeenCalled()
    expect(reads.forgetOpenBreakers).toHaveBeenCalled()
    expect(forgetAddresses).toHaveBeenCalled()
  })

  describe('on the timers', () => {
    it('re-reads maintenance mode every 5 seconds, and the others every minute', async () => {
      await start()
      await clock.advance(UNTRUSTED_SWITCH_REREAD_MS - 1)
      expect(reads.refreshMaintenance).not.toHaveBeenCalled()
      await clock.advance(1)
      expect(reads.refreshMaintenance).toHaveBeenCalledTimes(1)
      await clock.advance(UNTRUSTED_SWITCH_REREAD_MS)
      expect(reads.refreshMaintenance).toHaveBeenCalledTimes(2)
      // Not yet a minute: the others have not re-read.
      expect(reads.refreshModuleSwitch).not.toHaveBeenCalled()
      expect(reads.loadCustomRoles).not.toHaveBeenCalled()
      expect(reads.forgetOpenBreakers).not.toHaveBeenCalled()
      expect(forgetAddresses).not.toHaveBeenCalled()
      await clock.advance(SAFETY_REREAD_MS - 2 * UNTRUSTED_SWITCH_REREAD_MS)
      expect(reads.refreshModuleSwitch).toHaveBeenCalledTimes(1)
      expect(reads.loadCustomRoles).toHaveBeenCalledTimes(1)
      expect(reads.forgetOpenBreakers).toHaveBeenCalledTimes(1)
      expect(forgetAddresses).toHaveBeenCalledTimes(1)
      expect(reload).toHaveBeenCalledTimes(1)
      expect(reload).toHaveBeenCalledWith({ action: 'the 60-second safety re-read of the plugins' })
    })

    it('makes good a content clear of the plugins\' cache owed while Redis was down every 5 seconds, until it can (decision 0007 point 3)', async () => {
      await start()
      reads.settleContentClears.mockRejectedValueOnce(new Error('connect ECONNREFUSED'))
      await clock.advance(UNTRUSTED_SWITCH_REREAD_MS)
      expect(reads.settleContentClears).toHaveBeenCalledExactlyOnceWith(ports.cache)
      await clock.advance(UNTRUSTED_SWITCH_REREAD_MS)
      expect(reads.settleContentClears).toHaveBeenCalledTimes(2)
    })

    it('reloads the sandbox on the 5-second re-read only when the switch or versions changed', async () => {
      await start()
      await clock.advance(UNTRUSTED_SWITCH_REREAD_MS)
      expect(reads.untrustedSwitchState).toHaveBeenCalledTimes(1)
      expect(reload).not.toHaveBeenCalled()

      reads.untrustedSwitchState.mockResolvedValue('state-2')
      await clock.advance(UNTRUSTED_SWITCH_REREAD_MS)
      expect(reload).toHaveBeenCalledExactlyOnceWith({ action: 'the 5-second re-read of the untrusted plugins\' switch' })

      // Seen now: the same state does not reload again.
      await clock.advance(UNTRUSTED_SWITCH_REREAD_MS)
      expect(reads.untrustedSwitchState).toHaveBeenCalledTimes(3)
      expect(reload).toHaveBeenCalledTimes(1)
    })

    it('reloads on the first 5-second re-read when the first read of the switch failed', async () => {
      reads.untrustedSwitchState.mockRejectedValueOnce(new Error('db down'))
      await start()
      await clock.advance(UNTRUSTED_SWITCH_REREAD_MS)
      expect(reload).toHaveBeenCalledTimes(1)
    })
  })

  it('logs a re-read that failed and keeps following', async () => {
    const log = captureLog()
    try {
      await start()
      reads.refreshModuleSwitch.mockRejectedValueOnce(new Error('features down'))
      reads.loadCustomRoles.mockRejectedValueOnce(new Error('roles down'))
      await announce('modules')
      await announce('roles')
      expect(log.lines.map(line => line.msg)).toEqual(expect.arrayContaining(['could not re-read which modules are off', 'could not re-read the custom roles']))
      await announce('modules')
      expect(reads.refreshModuleSwitch).toHaveBeenCalledTimes(2)
    } finally {
      log.restore()
    }
  })

  it('stops every timer and subscription with the followers', async () => {
    await start()
    await Promise.all(followers.map(follower => follower.stop()))
    await announce('packages')
    await announce('modules')
    ports.reconnect()
    await clock.advance(SAFETY_REREAD_MS * 2)
    for (const mock of everything()) expect(mock).not.toHaveBeenCalled()
  })
})

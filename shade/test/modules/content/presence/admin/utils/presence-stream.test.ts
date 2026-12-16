import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openPresenceStream } from '../../../../../../modules/content/presence/admin/utils/presence-stream.ts'

/** An EventSource the test drives. */
class FakeSource extends EventTarget {
  static all: FakeSource[] = []
  readyState = 0
  closed = false
  constructor(readonly url: string) {
    super()
    FakeSource.all.push(this)
  }

  close() {
    this.closed = true
    this.readyState = 2
  }

  /** The browser gave up: the server answered with something that is no stream. */
  refused() {
    this.readyState = 2
    this.dispatchEvent(new Event('error'))
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('EventSource', FakeSource)
  // 0.5 draws exactly the step.
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
})
afterEach(() => {
  FakeSource.all = []
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('openPresenceStream', () => {
  it('hands the stream events to the editor, and opens it again after the browser gave up, waiting 500 ms and then twice as long up to 10 s', () => {
    const presence = vi.fn()
    openPresenceStream('/api/collections/posts/1/presence', { presence })
    FakeSource.all[0]!.dispatchEvent(new MessageEvent('presence', { data: '{"others":[]}' }))
    expect(presence).toHaveBeenCalledTimes(1)
    FakeSource.all[0]!.refused()
    vi.advanceTimersByTime(499)
    expect(FakeSource.all).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(FakeSource.all).toHaveLength(2)
    expect(FakeSource.all[1]!.url).toBe('/api/collections/posts/1/presence')
    // The new stream's events reach the editor too; a refusal in a row waits longer.
    FakeSource.all[1]!.dispatchEvent(new MessageEvent('presence', { data: '{"others":[]}' }))
    expect(presence).toHaveBeenCalledTimes(2)
    FakeSource.all[1]!.refused()
    vi.advanceTimersByTime(999)
    expect(FakeSource.all).toHaveLength(2)
    vi.advanceTimersByTime(1)
    expect(FakeSource.all).toHaveLength(3)
    for (let i = 0; i < 6; i++) {
      FakeSource.all.at(-1)!.refused()
      vi.advanceTimersByTime(10_000)
    }
    const count = FakeSource.all.length
    FakeSource.all.at(-1)!.refused()
    vi.advanceTimersByTime(9999)
    expect(FakeSource.all).toHaveLength(count)
    vi.advanceTimersByTime(1)
    expect(FakeSource.all).toHaveLength(count + 1)
    // Once it opens, the wait starts over.
    FakeSource.all.at(-1)!.dispatchEvent(new Event('open'))
    FakeSource.all.at(-1)!.refused()
    vi.advanceTimersByTime(500)
    expect(FakeSource.all).toHaveLength(count + 2)
  })

  it('spreads the wait over half to one and a half times the step', () => {
    openPresenceStream('/x', {})
    vi.mocked(Math.random).mockReturnValue(0)
    FakeSource.all[0]!.refused()
    vi.advanceTimersByTime(249)
    expect(FakeSource.all).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(FakeSource.all).toHaveLength(2)
  })

  it('leaves a stream the browser is retrying itself alone, and closes for good when told to', () => {
    const close = openPresenceStream('/x', {})
    FakeSource.all[0]!.dispatchEvent(new Event('error'))
    vi.advanceTimersByTime(60_000)
    expect(FakeSource.all).toHaveLength(1)
    FakeSource.all[0]!.refused()
    close()
    vi.advanceTimersByTime(60_000)
    expect(FakeSource.all).toHaveLength(1)
  })
})

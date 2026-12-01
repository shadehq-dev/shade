import { afterEach, describe, expect, it, vi } from 'vitest'
import { openPresenceStream } from '../../../../../features/presence/admin/utils/presence-stream.ts'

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

afterEach(() => {
  FakeSource.all = []
  vi.unstubAllGlobals()
})

describe('openPresenceStream', () => {
  it('hands the stream\'s events to the editor, and opens it again after the browser gave up, waiting 500 ms and then twice as long up to 10 s', () => {
    vi.stubGlobal('EventSource', FakeSource)
    const presence = vi.fn()
    const waits: number[] = []
    const runs: (() => void)[] = []
    openPresenceStream('/api/collections/posts/1/presence', { presence }, (run, ms) => {
      waits.push(ms)
      runs.push(run)
      return () => {}
    })
    FakeSource.all[0]!.dispatchEvent(new MessageEvent('presence', { data: '{"others":[]}' }))
    expect(presence).toHaveBeenCalledTimes(1)
    FakeSource.all[0]!.refused()
    expect(waits).toEqual([500])
    runs.shift()!()
    expect(FakeSource.all).toHaveLength(2)
    expect(FakeSource.all[1]!.url).toBe('/api/collections/posts/1/presence')
    // The new stream's events reach the editor too; a refusal in a row waits longer.
    FakeSource.all[1]!.dispatchEvent(new MessageEvent('presence', { data: '{"others":[]}' }))
    expect(presence).toHaveBeenCalledTimes(2)
    FakeSource.all[1]!.refused()
    expect(waits).toEqual([500, 1000])
    for (let i = 0; i < 8; i++) {
      runs.shift()!()
      FakeSource.all.at(-1)!.refused()
    }
    expect(Math.max(...waits)).toBe(10_000)
    // Once it opens, the wait starts over.
    runs.shift()!()
    FakeSource.all.at(-1)!.dispatchEvent(new Event('open'))
    FakeSource.all.at(-1)!.refused()
    expect(waits.at(-1)).toBe(500)
  })

  it('leaves a stream the browser is retrying itself alone, and closes for good when told to', () => {
    vi.stubGlobal('EventSource', FakeSource)
    const waits: number[] = []
    const cancelled = vi.fn()
    const close = openPresenceStream('/x', {}, (_run, ms) => {
      waits.push(ms)
      return cancelled
    })
    FakeSource.all[0]!.dispatchEvent(new Event('error'))
    expect(waits).toEqual([])
    FakeSource.all[0]!.refused()
    expect(waits).toEqual([500])
    close()
    expect(cancelled).toHaveBeenCalled()
    FakeSource.all[0]!.refused()
    expect(FakeSource.all).toHaveLength(1)
    expect(waits).toEqual([500])
  })
})

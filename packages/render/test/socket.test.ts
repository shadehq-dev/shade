import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '@shadestack/tree'
import { createIsland } from '../src/island.ts'
import { resolvePage } from '../src/resolve.ts'
import { backoff, MAX_ATTEMPTS, openSocket, socketAddress, type SocketEvents } from '../src/socket.ts'
import { bound, el, ex, lit, text, tree } from '../src/test-helpers.ts'

/** A WebSocket the test drives. */
class FakeSocket extends EventTarget {
  static all: FakeSocket[] = []
  readyState = 0
  sent: string[] = []
  closedWith: number | undefined
  readonly url: string
  constructor(url: string) {
    super()
    this.url = url
    FakeSocket.all.push(this)
  }

  send(text: string) {
    this.sent.push(text)
  }

  close(code?: number) {
    this.closedWith = code
  }

  open() {
    this.readyState = 1
    this.dispatchEvent(new Event('open'))
  }

  say(body: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(body) }))
  }

  drop(code: number) {
    this.readyState = 3
    this.dispatchEvent(Object.assign(new Event('close'), { code }))
  }
}

afterEach(() => {
  FakeSocket.all = []
  vi.unstubAllGlobals()
})

describe('socketAddress and backoff', () => {
  it('turns the account API address into a ws address with the path\'s parameters filled in and encoded', () => {
    expect(socketAddress('https://api.example.org', 'chat', '/rooms/:room/live', { room: 'a b' })).toBe('wss://api.example.org/api/v1/account/chat/rooms/a%20b/live')
    expect(socketAddress('http://localhost:4000', 'chat', '/live', {})).toBe('ws://localhost:4000/api/v1/account/chat/live')
  })

  it('waits twice as long each time, up to 30 seconds, with jitter below the step', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(attempt => backoff(attempt, () => 1))).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000, 30_000])
    expect(backoff(3, () => 0)).toBe(2000)
  })
})

describe('openSocket', () => {
  function open() {
    vi.stubGlobal('WebSocket', FakeSocket)
    const events: SocketEvents = { status: vi.fn(), message: vi.fn() }
    const waits: { run: () => void, ms: number }[] = []
    const schedule = (run: () => void, ms: number) => {
      waits.push({ run, ms })
      return () => {}
    }
    const link = openSocket('ws://x/live', events, { schedule })
    return { events, waits, link }
  }

  it('reports messages by type, ignores what is not the protocol and sends only while open', () => {
    const { events, link } = open()
    expect(link.send('{}')).toBe(false)
    FakeSocket.all[0]!.open()
    FakeSocket.all[0]!.say({ type: 'changed', data: { day: '2026-11-18' } })
    FakeSocket.all[0]!.say({ nope: true })
    expect(events.message).toHaveBeenCalledTimes(1)
    expect(events.message).toHaveBeenCalledWith('changed')
    expect(link.send('{"type":"refresh"}')).toBe(true)
    expect(FakeSocket.all[0]!.sent).toEqual(['{"type":"refresh"}'])
  })

  it('comes back after a drop, waiting longer each time it never opened, and says failed after the last try', () => {
    const { events, waits } = open()
    FakeSocket.all[0]!.open()
    FakeSocket.all[0]!.drop(1006)
    expect(events.status).toHaveBeenLastCalledWith('connecting')
    expect(waits).toHaveLength(1)
    waits.shift()!.run()
    expect(FakeSocket.all).toHaveLength(2)
    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt++) {
      FakeSocket.all.at(-1)!.drop(1006)
      expect(waits).toHaveLength(1)
      waits.shift()!.run()
    }
    FakeSocket.all.at(-1)!.drop(1006)
    expect(events.status).toHaveBeenLastCalledWith('failed')
    expect(waits).toHaveLength(0)
  })

  it('does not come back when it was refused or ended on purpose, and ends for good on close()', () => {
    const refused = open()
    refused.link.close()
    expect(FakeSocket.all[0]!.closedWith).toBe(1000)
    FakeSocket.all[0]!.drop(1006)
    expect(refused.waits).toHaveLength(0)
    const lost = open()
    FakeSocket.all[1]!.open()
    FakeSocket.all[1]!.drop(4403)
    expect(lost.events.status).toHaveBeenLastCalledWith('failed')
    expect(lost.waits).toHaveLength(0)
  })
})

describe('an island listening to a socket (decision 0011 point 21.6)', () => {
  const islandData = () => {
    const result = resolvePage({
      tree: tree({
        id: 'ci',
        type: 'island',
        render: 'client',
        state: { live: { type: 'socket', initial: lit(null) }, count: { type: 'number', initial: lit(0) } },
        children: [
          el('p', 'p', { }, [text('t', bound('state.live.status + \' \' + formatNumber(state.live.count) + \' \' + state.live.type'))], {
            events: [{ on: 'load', actions: [{ action: 'listenSocket', plugin: 'chat', path: '/rooms/:room', socket: 'live', params: { room: ex('\'a b\'') }, then: [{ action: 'setState', state: 'count', value: ex('state.count + 1') }] }] }]
          }),
          el('b', 'button', { type: 'button' }, [text('u', 'Refresh')], { events: [{ on: 'click', actions: [{ action: 'sendSocket', socket: 'live', type: 'refresh', data: { n: ex('state.count') } }] }] })
        ]
      } as TreeNode),
      locale: 'en'
    })
    expect(result.issues).toEqual([])
    return result.islands[0]!
  }

  it('starts closed in the server-rendered state, then follows the connection, runs `then` and sends', async () => {
    vi.stubGlobal('location', { href: 'http://localhost/' })
    const data = islandData()
    expect(data.state.live).toEqual({ status: 'closed', count: 0, type: '' })
    const links: { address: string, events: SocketEvents, send: ReturnType<typeof vi.fn>, close: ReturnType<typeof vi.fn> }[] = []
    const island = createIsland(data, {
      socket: (address, events) => {
        const link = { address, events, send: vi.fn(() => true), close: vi.fn() }
        links.push(link)
        return link
      }
    })
    await island.start()
    expect(links[0]!.address).toBe('ws://localhost/api/v1/account/chat/rooms/a%20b')
    expect(island.state().live).toEqual({ status: 'connecting', count: 0, type: '' })
    links[0]!.events.status('open')
    links[0]!.events.message('changed')
    expect(island.state()).toMatchObject({ live: { status: 'open', count: 1, type: 'changed' }, count: 1 })
    // Back after a drop: it looks again, without a message.
    links[0]!.events.status('connecting')
    links[0]!.events.status('open')
    expect(island.state().count).toBe(2)
    await island.dispatch(1, 'click', { value: '', checked: false })
    expect(links[0]!.send).toHaveBeenCalledWith('{"type":"refresh","data":{"n":2}}')
    // Starting again keeps the one connection; leaving the page ends it and later messages do nothing.
    await island.start()
    expect(links).toHaveLength(1)
    island.stop()
    expect(links[0]!.close).toHaveBeenCalledTimes(1)
    links[0]!.events.message('changed')
    expect(island.state().count).toBe(2)
  })
})

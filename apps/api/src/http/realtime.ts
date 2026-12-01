import { serviceUnavailable, ShadeError, type ShadeChannel } from '@shadestack/core/services'
import type { Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import { UNREADY_HEADER } from '../bootstrap/lifecycle.ts'
import type { AppEnv } from './env.ts'

/**
 * Realtime updates' streams (decision 0014 point 11): a page that keeps a realtime route's answer asks the route's own address
 * for `text/event-stream`; the dispatcher runs the route as for any call (its rate limit, auth and handler), and only
 * then opens the stream on the answer's topic. Each update is a `changed` event that says "ask again", never what
 * changed; so is Redis coming back after it was away (something may have changed meanwhile). A stream ends after
 * `REALTIME_STREAM_MS` (the browser opens it again, through the route's checks), is kept open through proxies with a
 * comment every `REALTIME_PING_MS`, and one address keeps at most `REALTIME_STREAMS_PER_IP` open in this container.
 */

export const REALTIME_STREAM_MS = 5 * 60_000
export const REALTIME_PING_MS = 25_000
export const REALTIME_STREAMS_PER_IP = 10
/**
 * The `retry:` of a `reconnect` event, in milliseconds: 500 to 2500, drawn for each stream, so the pages of a stopping
 * container do not all come back in the same instant.
 */
export function reconnectRetryMs(random: () => number = Math.random): number {
  return 500 + Math.floor(random() * 2001)
}

/** How long the browser waits before it opens a stream that ended or dropped again. */
const REALTIME_RETRY_MS = 5_000

const openStreams = new Map<string, number>()
/** Ends of the streams open now: each tells its page to reconnect and closes the stream. */
const endings = new Set<() => void>()

/**
 * Ends every open stream with a `reconnect` event (a stopping container, decision 0004 point 13.3): the page opens a new
 * stream at once, on another container, instead of waiting for this one's 5 minutes to pass.
 */
export function endRealtimeStreams(): void {
  for (const end of [...endings]) end()
}

/** How many streams wait for their end now (`streamLifetime`): each is forgotten again however it ends. */
export function openStreamEndings(): number {
  return endings.size
}

/**
 * Waits for a stream's end: its time is up (`ms`), the page went away (`onAbort`), or the container stops
 * (`endRealtimeStreams`, which first tells the page to reconnect through `sayReconnect`). Whichever comes first, its
 * ending is forgotten, so a stream that ran its full time keeps nothing alive. A stream that gets here after the
 * container's listener closed (`closed`, which its opening could not see: it was awaiting Redis) ends at once, since
 * `endRealtimeStreams` has already run without it.
 */
export async function streamLifetime(onAbort: (listener: () => void) => void, sayReconnect: () => Promise<unknown>, options: { ms?: number, closed?: () => boolean } = {}): Promise<void> {
  const ms = options.ms ?? REALTIME_STREAM_MS
  let end = () => {}
  try {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms)
      end = () => {
        void sayReconnect().catch(() => {}).finally(() => {
          clearTimeout(timer)
          resolve()
        })
      }
      endings.add(end)
      onAbort(() => {
        clearTimeout(timer)
        resolve()
      })
      if (options.closed?.()) end()
    })
  } finally {
    endings.delete(end)
  }
}

/** Gives back one of an address's stream slots. */
function release(ip: string): void {
  const left = (openStreams.get(ip) ?? 1) - 1
  if (left > 0) openStreams.set(ip, left)
  else openStreams.delete(ip)
}

/** Whether this call asks for the route's realtime updates rather than its answer (the browser's `EventSource`). */
export function wantsRealtimeUpdates(c: Context<AppEnv>): boolean {
  return c.req.method === 'GET' && (c.req.header('accept') ?? '').includes('text/event-stream')
}

/**
 * A container whose listener closed takes no new stream: one opened after the streams ended would outlast the deadline
 * (a request on a kept connection). The page opens it again, and a proxy may send it to another container
 * (bootstrap/lifecycle.ts). During the drain delay streams are still accepted; they end with the rest when the listener
 * closes (`endRealtimeStreams`).
 */
export function refuseWhileClosed(c: Context<AppEnv>): void {
  if (!c.var.runtime.lifecycle.closed) return
  c.header(UNREADY_HEADER, 'stopping')
  throw serviceUnavailable({ key: 'api.errors.realtimeUnavailable' }, 'Realtime updates are not available just now')
}

/** The stream of a topic's updates, for an address that may read the route's answer. */
export async function realtimeStream(c: Context<AppEnv>, channel: ShadeChannel, ip: string): Promise<Response> {
  refuseWhileClosed(c)
  // The slot is taken before anything is awaited, so opens that come together are counted together.
  const open = openStreams.get(ip) ?? 0
  if (open >= REALTIME_STREAMS_PER_IP) throw new ShadeError('RATE_LIMITED', 'Too many realtime updates open from this address')
  openStreams.set(ip, open + 1)
  const { messages } = c.var.runtime.redis.ports
  let changed: () => void = () => {}
  // Subscribed before the stream answers: a Redis that is away answers 503, and the page's repeat asks instead.
  const unsubscribe = await messages.subscribe(channel, () => changed(), () => changed()).catch(() => {
    release(ip)
    throw serviceUnavailable({ key: 'api.errors.realtimeUnavailable' }, 'Realtime updates are not available just now')
  })
  c.header('X-Accel-Buffering', 'no')
  return streamSSE(c, async (stream) => {
    const pings = setInterval(() => void stream.write(': ping\n\n').catch(() => {}), REALTIME_PING_MS)
    try {
      changed = () => void stream.writeSSE({ event: 'changed', data: '{}' }).catch(() => {})
      await stream.writeSSE({ event: 'ready', data: '{}', retry: REALTIME_RETRY_MS })
      await streamLifetime(listener => stream.onAbort(listener), () => stream.writeSSE({ event: 'reconnect', data: '{}', retry: reconnectRetryMs() }), { closed: () => c.var.runtime.lifecycle.closed })
    } finally {
      clearInterval(pings)
      changed = () => {}
      release(ip)
      await unsubscribe().catch(() => {})
    }
  })
}

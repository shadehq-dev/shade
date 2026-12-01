import { entryPresence, entrySavedBy, heartbeatEntry, leaveEntry, presenceChannel, serviceUnavailable, ShadeError, type PresentMember, type ShadeMessage } from '@shadestack/core/services'
import type { MiddlewareHandler } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { AppEnv, Ctx } from '../env.ts'
import { param } from '../input.ts'
import { LIMITS } from '../limits.ts'
import { REALTIME_PING_MS, reconnectRetryMs, refuseWhileClosed, streamLifetime, wantsRealtimeUpdates } from '../realtime.ts'
import { contextFromSession } from '../middleware/auth.ts'
import { applyRateLimit } from '../middleware/protection.ts'

/*
 * Who else has an entry open (routes/api.ts: /api/collections/:slug/:id/presence; decision 0014 point 11, realtime updates
 * on team members' screens). The entry editor sends a heartbeat (POST) every 10 seconds while it is open and visible,
 * says goodbye (DELETE) when it closes, and listens (GET with `text/event-stream`) for:
 * - `presence`: the other members who have it open, `{ others: [{ id, name }] }`, at once and whenever that changes;
 * - `saved`: another member saved the entry, `{ by: <name> | null }` (null: nobody's save, or a member who is gone).
 *
 * A server-sent stream like the visitors' realtime updates (`http/realtime.ts`): the admin is on the API's own origin with its
 * session cookie, and only the server has news, so no two-way connection is needed. Every call goes through the
 * service's checks (a team member in person who may read the collection); the stream reads the session again and
 * checks again on every message and every `PRESENCE_CHECK_MS`, and ends when either fails. Saves and changes of who is there come from
 * every container through Redis (`presenceChannel`). Session only, never a token; read without extending the session.
 */

/** How often an open stream checks the session and the read action again, and reads who is there (expired members go). */
export const PRESENCE_CHECK_MS = 10_000
/** The streams one member keeps open in this container (an editor per tab). */
export const PRESENCE_STREAMS_PER_MEMBER = 10

const openStreams = new Map<string, number>()

function release(member: string): void {
  const left = (openStreams.get(member) ?? 1) - 1
  if (left > 0) openStreams.set(member, left)
  else openStreams.delete(member)
}

/** The other members with the entry open; as a stream when asked for `text/event-stream`. */
export async function show(c: Ctx) {
  const slug = param(c, 'slug')
  const id = param(c, 'id')
  const others = await entryPresence(c.var.ctx, slug, id)
  if (!wantsRealtimeUpdates(c)) return c.json({ others })
  return presenceStream(c, slug, id, others)
}

/** The heartbeat's budget, per account (`LIMITS.entryPresence`). */
export const heartbeatLimit: MiddlewareHandler<AppEnv> = async (c, next) => {
  const account = c.var.ctx.actor?.id
  if (account) await applyRateLimit(c, { ...LIMITS.entryPresence, key: { account } })
  return next()
}

export async function heartbeat(c: Ctx) {
  await heartbeatEntry(c.var.ctx, param(c, 'slug'), param(c, 'id'))
  return c.body(null, 204)
}

export async function leave(c: Ctx) {
  await leaveEntry(c.var.ctx, param(c, 'slug'), param(c, 'id'))
  return c.body(null, 204)
}

async function presenceStream(c: Ctx, slug: string, id: string, first: PresentMember[]): Promise<Response> {
  refuseWhileClosed(c)
  const member = c.var.ctx.actor!.id
  // The slot is taken before anything is awaited, so opens that come together are counted together.
  const open = openStreams.get(member) ?? 0
  if (open >= PRESENCE_STREAMS_PER_MEMBER) throw new ShadeError('RATE_LIMITED', 'Too many editors open for this account')
  openStreams.set(member, open + 1)
  let heard: (message: ShadeMessage | null) => void = () => {}
  const unsubscribe = await c.var.runtime.redis.ports.messages.subscribe(presenceChannel(slug, id), message => heard(message), () => heard(null)).catch(() => {
    release(member)
    throw serviceUnavailable({ key: 'presence.errors.unavailable' }, 'Who else has this open is not available just now')
  })
  c.header('X-Accel-Buffering', 'no')
  return streamSSE(c, async (stream) => {
    let last = ''
    let end = () => {}
    const sendOthers = async (others: PresentMember[]) => {
      const data = JSON.stringify({ others })
      if (data === last) return
      last = data
      await stream.writeSSE({ event: 'presence', data })
    }
    // Each time, the session and the read action again (the service's checks): either refused, the stream ends.
    const fresh = () => contextFromSession(c, { background: true })
    const reread = () => fresh().then(ctx => entryPresence(ctx, slug, id)).then(sendOthers).catch(() => end())
    // A save someone else made, and who it was.
    const saved = () => fresh().then(ctx => entrySavedBy(ctx, slug, id)).then(async (by) => {
      if (by?.id === member) return
      await stream.writeSSE({ event: 'saved', data: JSON.stringify({ by: by?.name ?? null }) })
    }).catch(() => end())
    const pings = setInterval(() => void stream.write(': ping\n\n').catch(() => {}), REALTIME_PING_MS)
    const checks = setInterval(() => void reread(), PRESENCE_CHECK_MS)
    try {
      heard = message => void (message?.kind === 'saved' ? saved() : reread())
      await stream.writeSSE({ event: 'ready', data: '{}', retry: 5_000 })
      await sendOthers(first)
      await streamLifetime((listener) => {
        end = listener
        stream.onAbort(listener)
      }, () => stream.writeSSE({ event: 'reconnect', data: '{}', retry: reconnectRetryMs() }), { closed: () => c.var.runtime.lifecycle.closed })
    } finally {
      clearInterval(pings)
      clearInterval(checks)
      heard = () => {}
      release(member)
      await unsubscribe().catch(() => {})
    }
  })
}

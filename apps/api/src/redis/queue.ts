import { randomUUID } from 'node:crypto'
import type { Redis } from 'ioredis'
import { checkDedupeKey, DEDUPE_TTL_MS, type QueuedJob, type WorkQueue } from '@shadestack/core/services'
import type { KeyOf } from './keys.ts'
import { PROMOTE, SETTLE } from './scripts.ts'

/** The consumer group every queue's stream has. */
const GROUP = 'shade'
/** How many delayed jobs one claim moves onto the stream at most. */
const PROMOTE_BATCH = 100

/**
 * The work queue port on Redis: `queue:<queue>` is a stream with a consumer group, with `:delayed` (a sorted set of
 * jobs not due yet), `:claimed` (job id → stream entry) and `:dedupe:<key>` beside it.
 */
export function createQueue(client: Redis, key: KeyOf): WorkQueue {
  const groups = new Set<string>()
  const queueKeys = (queue: string) => {
    const stream = key('queue', queue)
    return { stream, delayed: `${stream}:delayed`, claimed: `${stream}:claimed`, dedupe: (dedupeKey: string) => `${stream}:dedupe:${dedupeKey}` }
  }
  /** Makes the stream and its group, once per process while Redis keeps them (reading from the start, so nothing added before is missed). */
  async function ensureGroup(stream: string): Promise<void> {
    if (groups.has(stream)) return
    try {
      await client.xgroup('CREATE', stream, GROUP, '0', 'MKSTREAM')
    } catch (error) {
      if (!String((error as Error).message).startsWith('BUSYGROUP')) throw error
    }
    groups.add(stream)
  }
  /**
   * Runs `read` on the stream's group. Redis that restarted kept no stream (the deploy template's Valkey keeps no data on
   * disk), so a group made before is gone: it is made again and `read` runs once more.
   */
  async function onGroup<T>(stream: string, read: () => Promise<T>): Promise<T> {
    await ensureGroup(stream)
    try {
      return await read()
    } catch (error) {
      if (!String((error as Error).message).startsWith('NOGROUP')) throw error
      groups.delete(stream)
      await ensureGroup(stream)
      return await read()
    }
  }
  type Entry = [id: string, fields: string[]]
  const field = (fields: string[], name: string) => {
    const at = fields.indexOf(name)
    return at >= 0 && at % 2 === 0 ? fields[at + 1] : undefined
  }

  /** Takes a claimed job off the stream and puts it in the delayed set as `job` (its next attempt, or the same). */
  async function settleLater(name: string, job: QueuedJob, delayMs: number): Promise<void> {
    const keys = queueKeys(name)
    const later = JSON.stringify({ id: job.id, payload: job.payload ?? null, attempt: job.attempt, enqueuedAt: job.enqueuedAt, ...(job.postponedSince === undefined ? {} : { postponedSince: job.postponedSince }) })
    const dedupe = await client.eval(SETTLE, 3, keys.stream, keys.claimed, keys.delayed, job.id, GROUP, Date.now() + Math.max(0, delayMs), later) as string | null
    // Still in flight: its dedupe key holds as long again, so the outbox's hourly resend adds no second copy of a job
    // retried or postponed for more than a day.
    if (dedupe) await client.pexpire(keys.dedupe(dedupe), DEDUPE_TTL_MS)
  }

  return {
    async add(name, payload, addOptions = {}) {
      const dedupeKey = checkDedupeKey(addOptions.dedupeKey)
      const keys = queueKeys(name)
      const id = randomUUID()
      if (dedupeKey !== undefined) {
        const taken = await client.set(keys.dedupe(dedupeKey), id, 'PX', DEDUPE_TTL_MS, 'NX')
        if (taken !== 'OK') {
          const existing = await client.get(keys.dedupe(dedupeKey))
          if (existing) return existing
          // It expired in between: this job takes the key.
          await client.set(keys.dedupe(dedupeKey), id, 'PX', DEDUPE_TTL_MS)
        }
      }
      const job = JSON.stringify({ id, payload: payload ?? null, attempt: 1, enqueuedAt: Date.now() })
      const delayMs = addOptions.delayMs ?? 0
      if (delayMs > 0) {
        await client.zadd(keys.delayed, Date.now() + delayMs, `${dedupeKey ?? ''}\n${job}`)
      } else {
        await onGroup(keys.stream, () => client.xadd(keys.stream, '*', 'dedupe', dedupeKey ?? '', 'job', job))
      }
      return id
    },
    async claim(name, consumer, { max, visibilityMs }) {
      const keys = queueKeys(name)
      await ensureGroup(keys.stream)
      await client.eval(PROMOTE, 2, keys.stream, keys.delayed, Date.now(), PROMOTE_BATCH)
      // Claimed before and never acked within `visibilityMs` (its consumer died): back to work.
      const [, reclaimed] = await onGroup(keys.stream, () => client.xautoclaim(keys.stream, GROUP, consumer, Math.max(0, Math.floor(visibilityMs)), '0-0', 'COUNT', max) as Promise<[string, (Entry | null)[], string[]]>)
      const entries: Entry[] = reclaimed.filter((entry): entry is Entry => Array.isArray(entry) && Array.isArray(entry[1]))
      // A claim that ran out counts as a try (its handler may have stopped the worker): how often each was handed out.
      const deliveries = new Map<string, number>()
      for (const [entry] of entries) {
        const [pending] = await client.xpending(keys.stream, GROUP, entry, entry, 1) as [string, string, number, number][]
        deliveries.set(entry, Number(pending?.[3] ?? 1))
      }
      if (entries.length < max) {
        const read = await onGroup(keys.stream, () => client.xreadgroup('GROUP', GROUP, consumer, 'COUNT', max - entries.length, 'STREAMS', keys.stream, '>') as Promise<[string, Entry[]][] | null>)
        entries.push(...(read?.[0]?.[1] ?? []))
      }
      const jobs: QueuedJob[] = []
      for (const [entry, fields] of entries) {
        const raw = field(fields, 'job')
        if (!raw) continue
        const job = JSON.parse(raw) as Omit<QueuedJob, 'queue'>
        await client.hset(keys.claimed, job.id, `${entry}\n${field(fields, 'dedupe') ?? ''}`)
        const attempt = job.attempt + (deliveries.get(entry) ?? 1) - 1
        jobs.push({ id: job.id, queue: name, payload: job.payload, attempt, enqueuedAt: job.enqueuedAt, ...(job.postponedSince === undefined ? {} : { postponedSince: job.postponedSince }) })
      }
      return jobs
    },
    async ack(name, id) {
      const keys = queueKeys(name)
      const dedupe = await client.eval(SETTLE, 3, keys.stream, keys.claimed, keys.delayed, id, GROUP, '', '') as string | null
      if (dedupe) await client.del(keys.dedupe(dedupe))
    },
    async retry(name, job, delayMs) {
      // A job once postponed keeps when that began, so its tries go on counting past the day (decision 0018 point 13.8).
      await settleLater(name, { ...job, attempt: job.attempt + 1 }, delayMs)
    },
    async postpone(name, job, delayMs) {
      await settleLater(name, { ...job, postponedSince: job.postponedSince ?? Date.now() }, delayMs)
    },
    async release(name, job, delayMs = 0) {
      // Due at once, or after `delayMs`: the next claim then moves it onto the stream as a fresh entry, so its try is not
      // counted twice.
      await settleLater(name, job, delayMs)
    },
    async depth(name) {
      const keys = queueKeys(name)
      const [length, pending, delayed] = await Promise.all([
        client.xlen(keys.stream),
        onGroup(keys.stream, () => client.xpending(keys.stream, GROUP) as Promise<[number, ...unknown[]]>),
        client.zcard(keys.delayed)
      ])
      const claimed = Number(pending[0] ?? 0)
      return { ready: length - claimed, delayed, claimed }
    },
    async holds(name, dedupeKey) {
      return await client.exists(queueKeys(name).dedupe(checkDedupeKey(dedupeKey)!)) === 1
    }
  }
}

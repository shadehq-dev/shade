import { createHash, randomBytes } from 'node:crypto'
import type { Cache } from './ports.ts'

/** A ticket given out, and when it lapses. */
export interface IssuedTicket {
  ticket: string
  expiresAt: string
}

/**
 * The tickets an admin gets for signing in again before a backup download or an export (decision 0003 points 10 and 11):
 * random, kept in the cache only as a hash with what they are bound to, for `ttlMs`, and taken once.
 */
export function oneTimeTickets<T>(prefix: string, ttlMs: number) {
  const key = (ticket: string) => `${prefix}:${createHash('sha256').update(ticket).digest('hex')}`
  return {
    async issue(cache: Cache, bound: T): Promise<IssuedTicket> {
      const ticket = randomBytes(32).toString('base64url')
      await cache.set(key(ticket), bound, ttlMs)
      return { ticket, expiresAt: new Date(Date.now() + ttlMs).toISOString() }
    },
    /** What the ticket is bound to, or null when it was used, has expired or never existed. Used up either way. */
    take: (cache: Cache, ticket: string): Promise<T | null> => cache.take<T>(key(ticket))
  }
}

/** Calls `done` when the stream ends, fails or is dropped by the browser. */
export async function* whenStreamEnds(body: AsyncIterable<Uint8Array>, done: () => void): AsyncIterable<Uint8Array> {
  try {
    yield* body
  } finally {
    done()
  }
}

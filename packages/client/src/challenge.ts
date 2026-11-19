/*
 * Solving a proof-of-work challenge in the visitor's browser (ALTCHA v1, decision FO7): SHADE's own solver, with Web
 * Crypto and no widget or outside script. A plugin's public route `GET /challenge` answers the challenge; the
 * solution goes back in the body field `altcha`, so a bot pays in CPU time.
 */

/** What a plugin's `GET /challenge` route answers (`maxnumber` is 1,000,000 when it is left out). */
export interface PowChallenge {
  algorithm: 'SHA-256'
  /** Lowercase hex of SHA-256(`salt` + the number). */
  challenge: string
  maxnumber?: number
  salt: string
  signature: string
}

export interface SolveChallengeOptions {
  signal?: AbortSignal
}

const DEFAULT_MAX_NUMBER = 1_000_000
/** The most numbers the browser tries: a larger challenge fails rather than spins. */
export const MAX_CHALLENGE_NUMBER = 10_000_000
/** How many numbers are hashed together before the browser is given a moment (and the signal looked at). */
const BATCH = 500

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Finds the number from 0 to `maxnumber` whose hash with the salt is the challenge and returns the answer to send as the
 * body field `altcha`: base64 of the JSON `{ algorithm, challenge, number, salt, signature }`. Throws an `Error` for a
 * challenge that is malformed, uses another algorithm, asks for more than `MAX_CHALLENGE_NUMBER` tries or has no solution,
 * and the signal's reason when it is aborted.
 */
export async function solveChallenge(challenge: unknown, options: SolveChallengeOptions = {}): Promise<string> {
  if (typeof challenge !== 'object' || challenge === null) throw new Error('The challenge is not an object')
  const { algorithm, challenge: target, maxnumber = DEFAULT_MAX_NUMBER, salt, signature } = challenge as Record<string, unknown>
  if (algorithm !== 'SHA-256') throw new Error(`The challenge's algorithm ${String(algorithm)} is not supported`)
  if (typeof target !== 'string' || typeof salt !== 'string' || typeof signature !== 'string') throw new Error('The challenge is incomplete')
  if (typeof maxnumber !== 'number' || !Number.isInteger(maxnumber) || maxnumber < 0) throw new Error('The challenge\'s maxnumber is not a whole number')
  if (maxnumber > MAX_CHALLENGE_NUMBER) throw new Error('The challenge is too large to solve here')
  const encoder = new TextEncoder()
  const hash = async (number: number) => hex(await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(salt + String(number))))
  // Hashes go in batches: one at a time, each waits for its own round trip to the browser's crypto.
  for (let first = 0; first <= maxnumber; first += BATCH) {
    options.signal?.throwIfAborted()
    const hashes = await Promise.all(Array.from({ length: Math.min(BATCH, maxnumber - first + 1) }, (_, offset) => hash(first + offset)))
    const found = hashes.indexOf(target)
    if (found !== -1) {
      const json = JSON.stringify({ algorithm, challenge: target, number: first + found, salt, signature })
      return btoa(Array.from(encoder.encode(json), byte => String.fromCharCode(byte)).join(''))
    }
    // A moment for the page between batches.
    await new Promise<void>(resolve => setTimeout(resolve, 0))
  }
  throw new Error('The challenge has no solution')
}

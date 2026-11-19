import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { solveChallenge } from '../src/challenge.ts'

function challengeFor(number: number, extra: Record<string, unknown> = {}) {
  const salt = 'c0ffee?expires=9999999999'
  return { algorithm: 'SHA-256', challenge: createHash('sha256').update(salt + String(number)).digest('hex'), maxnumber: 2000, salt, signature: 'sig-1', ...extra }
}

describe('solveChallenge', () => {
  it('finds the number and answers base64 of the JSON the route checks', async () => {
    const given = challengeFor(1234)
    const answer = JSON.parse(Buffer.from(await solveChallenge(given), 'base64').toString('utf8'))
    expect(answer).toEqual({ algorithm: 'SHA-256', challenge: given.challenge, number: 1234, salt: given.salt, signature: 'sig-1' })
  })

  it('tries up to 1,000,000 numbers when maxnumber is left out, and 0 is a number', async () => {
    const { maxnumber: _, ...given } = challengeFor(0)
    expect(JSON.parse(Buffer.from(await solveChallenge(given), 'base64').toString('utf8')).number).toBe(0)
  })

  it('encodes a salt beyond ASCII as UTF-8', async () => {
    const given = challengeFor(7, { salt: 'zout-é' })
    given.challenge = createHash('sha256').update('zout-é7').digest('hex')
    const answer = JSON.parse(Buffer.from(await solveChallenge(given), 'base64').toString('utf8'))
    expect(answer).toMatchObject({ number: 7, salt: 'zout-é' })
  })

  it('refuses another algorithm, a too large maxnumber, a malformed challenge and one without a solution', async () => {
    await expect(solveChallenge(challengeFor(1, { algorithm: 'SHA-1' }))).rejects.toThrow('not supported')
    await expect(solveChallenge(challengeFor(1, { maxnumber: 10_000_001 }))).rejects.toThrow('too large')
    await expect(solveChallenge(challengeFor(1, { maxnumber: -1 }))).rejects.toThrow('maxnumber')
    await expect(solveChallenge(null)).rejects.toThrow('not an object')
    await expect(solveChallenge({ algorithm: 'SHA-256' })).rejects.toThrow('incomplete')
    await expect(solveChallenge(challengeFor(5000))).rejects.toThrow('no solution')
  })

  it('stops when the signal is aborted', async () => {
    const controller = new AbortController()
    controller.abort(new Error('gone'))
    await expect(solveChallenge(challengeFor(1), { signal: controller.signal })).rejects.toThrow('gone')
  })
})

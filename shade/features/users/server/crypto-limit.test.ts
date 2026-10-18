import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * node:crypto's scrypt, with two switches: `held` keeps every hash waiting until the test lets it go (to count how
 * many run at once), `failing` answers the way Node does when the memory for a hash cannot be allocated.
 */
const scryptControl = vi.hoisted(() => ({
  held: false,
  failing: false,
  running: 0,
  most: 0,
  waiting: [] as (() => void)[]
}))

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>()
  type Callback = (error: Error | null, key: Buffer) => void
  const scrypt = (password: string, salt: Buffer, keyLength: number, options: import('node:crypto').ScryptOptions, callback: Callback) => {
    const control = scryptControl
    control.running++
    control.most = Math.max(control.most, control.running)
    const run = () => {
      if (control.failing) {
        control.running--
        callback(new Error('Deriving bits failed'), Buffer.alloc(0))
        return
      }
      actual.scrypt(password, salt, keyLength, options, (error, key) => {
        control.running--
        callback(error, key)
      })
    }
    if (control.held) control.waiting.push(run)
    else run()
  }
  return { ...actual, scrypt, default: { ...actual, scrypt } }
})

const { DEFAULT_PASSWORD_HASH_CONCURRENCY, hashPassword, limitPasswordHashing, verifyPassword } = await import('./crypto')

/** Lets the event loop run until `check` holds (scrypt itself runs on Node's thread pool). */
const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true), { timeout: 10_000 })

describe('password hashing limit', () => {
  afterEach(() => {
    Object.assign(scryptControl, { held: false, failing: false, running: 0, most: 0 })
    for (const run of scryptControl.waiting.splice(0)) run()
    limitPasswordHashing?.(DEFAULT_PASSWORD_HASH_CONCURRENCY)
  })

  it('hashes two passwords at once by default, the rest in turn', async () => {
    const hash = await hashPassword('correct horse battery staple')
    scryptControl.held = true
    const checks = Array.from({ length: 6 }, (_, i) => i % 2 ? hashPassword(`password ${i}`) : verifyPassword('correct horse battery staple', hash))
    await until(() => scryptControl.waiting.length >= 2)
    // The others are waiting their turn, not started.
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(scryptControl.running).toBe(2)

    scryptControl.held = false
    for (const run of scryptControl.waiting.splice(0)) run()
    const results = await Promise.all(checks)
    expect(results.filter(result => result === true)).toHaveLength(3)
    expect(results.filter(result => typeof result === 'string')).toHaveLength(3)
    expect(scryptControl.most).toBe(2)
    expect(DEFAULT_PASSWORD_HASH_CONCURRENCY).toBe(2)
  })

  it('takes its limit from limitPasswordHashing, also for those already waiting', async () => {
    limitPasswordHashing(1)
    scryptControl.held = true
    const hashes = Array.from({ length: 4 }, (_, i) => hashPassword(`password ${i}`))
    await until(() => scryptControl.waiting.length >= 1)
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(scryptControl.running).toBe(1)

    limitPasswordHashing(3)
    await until(() => scryptControl.waiting.length === 3)
    expect(scryptControl.running).toBe(3)
    scryptControl.held = false
    for (const run of scryptControl.waiting.splice(0)) run()
    expect(await Promise.all(hashes)).toHaveLength(4)
    expect(scryptControl.most).toBe(3)
    expect(() => limitPasswordHashing(0)).toThrow()
  })

  it('passes on a hash that could not be allocated instead of calling the password wrong, and frees its place', async () => {
    const hash = await hashPassword('correct horse battery staple')
    scryptControl.failing = true
    await expect(verifyPassword('correct horse battery staple', hash)).rejects.toThrow('Deriving bits failed')
    await expect(hashPassword('correct horse battery staple')).rejects.toThrow('Deriving bits failed')

    // The failed hashes gave their places back: the next ones run.
    scryptControl.failing = false
    expect(await verifyPassword('correct horse battery staple', hash)).toBe(true)
    expect(await verifyPassword('correct horse battery stapler', hash)).toBe(false)
  })
})

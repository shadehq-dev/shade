import { isShadeError } from '../../../../kernel/errors.ts'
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
  waiting: [] as (() => void)[],
  /** The passwords in the order their hashes started. */
  order: [] as string[]
}))

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>()
  type Callback = (error: Error | null, key: Buffer) => void
  const scrypt = (password: string, salt: Buffer, keyLength: number, options: import('node:crypto').ScryptOptions, callback: Callback) => {
    const control = scryptControl
    control.order.push(password)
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

const { DEFAULT_PASSWORD_HASH_CONCURRENCY, hashPassword, limitPasswordHashing, PASSWORD_HASH_LINE, passwordHashing, verifyPassword } = await import('../../../../features/team/server/crypto.ts')

/** Lets the event loop run until `check` holds (scrypt itself runs on Node's thread pool). */
const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true), { timeout: 10_000 })

describe('password hashing limit', () => {
  afterEach(async () => {
    vi.useRealTimers()
    // Whatever a test left in line runs out at once (failing), so the next test starts with no hash under way.
    Object.assign(scryptControl, { held: false, failing: true })
    for (const run of scryptControl.waiting.splice(0)) run()
    await until(() => passwordHashing().running === 0)
    Object.assign(scryptControl, { failing: false, running: 0, most: 0, order: [] })
    limitPasswordHashing(DEFAULT_PASSWORD_HASH_CONCURRENCY)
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

  /** A refusal for a hash that could not wait its turn: UNAVAILABLE (503), not a wrong password. */
  const busy = { code: 'UNAVAILABLE', message: 'Too many passwords are being checked at once. Try again in a moment.' }
  /** Lets promise callbacks and Node's pending callbacks run; with fake timers, setImmediate stays real. */
  const settle = () => new Promise(resolve => setImmediate(resolve))
  /**
   * Lets the held hash finish and waits until the next one has started. Polled on the real clock: `vi.waitFor` would
   * move fake timers on, and so time out the hashes waiting.
   */
  async function finishFirst() {
    const started = scryptControl.order.length
    scryptControl.waiting.shift()!()
    const deadline = Date.now() + 10_000
    while (scryptControl.order.length === started) {
      if (Date.now() > deadline) throw new Error('The next hash did not start')
      await settle()
    }
    await settle()
  }

  it('keeps at most 50 waiting in each line, refuses the next as UNAVAILABLE, and lets editors go first', async () => {
    const hash = await hashPassword('correct horse battery staple')
    limitPasswordHashing(1)
    scryptControl.held = true
    const first = hashPassword('first', { line: 'accounts' })
    const visitors = Array.from({ length: PASSWORD_HASH_LINE.maxWaiting }, (_, i) => hashPassword(`visitor ${i}`, { line: 'accounts' }))
    expect(PASSWORD_HASH_LINE.maxWaiting).toBe(50)
    expect(passwordHashing()).toEqual({ running: 1, team: 0, accounts: 50 })

    // The 51st visitor is refused at once: a busy server, never a wrong password.
    await expect(hashPassword('one too many', { line: 'accounts' })).rejects.toMatchObject(busy)
    const refused = await verifyPassword('correct horse battery staple', hash, { line: 'accounts' }).catch((error: unknown) => error)
    expect(isShadeError(refused) && refused.code).toBe('UNAVAILABLE')

    // Editors wait in their own line, and the place that frees up goes to them before the visitors who came first.
    const editor = verifyPassword('correct horse battery staple', hash)
    const editorHash = hashPassword('editor', { line: 'team' })
    expect(passwordHashing()).toEqual({ running: 1, team: 2, accounts: 50 })
    await finishFirst()
    expect(scryptControl.order.slice(-1)).toEqual(['correct horse battery staple'])
    await finishFirst()
    expect(scryptControl.order.slice(-1)).toEqual(['editor'])
    await finishFirst()
    expect(scryptControl.order.slice(-1)).toEqual(['visitor 0'])
    expect(await editor).toBe(true)
    expect(await editorHash).toMatch(/^scrypt\$/)
    expect(await first).toMatch(/^scrypt\$/)

    // A full editors' line refuses editors the same way, whatever the visitors' line holds.
    scryptControl.failing = true
    const editors = Array.from({ length: PASSWORD_HASH_LINE.maxWaiting }, (_, i) => hashPassword(`editor ${i}`))
    await expect(hashPassword('one editor too many')).rejects.toMatchObject(busy)
    scryptControl.held = false
    for (const run of scryptControl.waiting.splice(0)) run()
    await Promise.allSettled([...visitors, ...editors])
    expect(passwordHashing()).toEqual({ running: 0, team: 0, accounts: 0 })
  })

  it('refuses a hash that waited 10 seconds as UNAVAILABLE and takes it out of the line', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    limitPasswordHashing(1)
    scryptControl.held = true
    const first = hashPassword('first')
    const editor = hashPassword('editor')
    const visitor = hashPassword('visitor', { line: 'accounts' })
    const settled = vi.fn()
    editor.then(settled, settled)
    visitor.then(settled, settled)

    await vi.advanceTimersByTimeAsync(PASSWORD_HASH_LINE.waitMs - 1)
    expect(settled).not.toHaveBeenCalled()
    expect(passwordHashing()).toEqual({ running: 1, team: 1, accounts: 1 })
    await vi.advanceTimersByTimeAsync(1)
    await expect(editor).rejects.toMatchObject(busy)
    await expect(visitor).rejects.toMatchObject(busy)
    expect(PASSWORD_HASH_LINE.waitMs).toBe(10_000)
    expect(passwordHashing()).toEqual({ running: 1, team: 0, accounts: 0 })

    // The one that was running is not timed out (only waiting is), and its place is free again afterwards.
    scryptControl.held = false
    scryptControl.waiting.shift()!()
    expect(await first).toMatch(/^scrypt\$/)
    expect(passwordHashing()).toEqual({ running: 0, team: 0, accounts: 0 })
    expect(await hashPassword('next')).toMatch(/^scrypt\$/)
    expect(scryptControl.order).toEqual(['first', 'next'])
  })

  it('times a hash out only while it waits: one that started in time is not refused', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    limitPasswordHashing(1)
    scryptControl.held = true
    const first = hashPassword('first')
    const second = hashPassword('second', { line: 'accounts' })
    await vi.advanceTimersByTimeAsync(PASSWORD_HASH_LINE.waitMs - 1)
    await finishFirst()
    expect(scryptControl.order).toEqual(['first', 'second'])
    // A third joins the line just after; the second's ten seconds pass without touching it or the second.
    const third = hashPassword('third', { line: 'accounts' })
    await vi.advanceTimersByTimeAsync(2)
    expect(passwordHashing()).toEqual({ running: 1, team: 0, accounts: 1 })
    scryptControl.held = false
    scryptControl.waiting.shift()!()
    expect(await first).toMatch(/^scrypt\$/)
    expect(await second).toMatch(/^scrypt\$/)
    expect(await third).toMatch(/^scrypt\$/)
    expect(scryptControl.order).toEqual(['first', 'second', 'third'])
  })
})

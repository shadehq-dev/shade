import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asPlugin, forPlugin, type ServiceContext } from '../../kernel/context.ts'
import { configureLog, log, loggerFor, type LogWriter } from '../../kernel/log.ts'
import { runWithRequestId } from '../../kernel/log-context.ts'
import { SHADE_VERSION } from '../../kernel/version.ts'

/*
 * The logger (decision 0019 points 11.2 and 11.6): one JSON line with the request id of what is running, the plugin when it
 * runs for one, and nothing personal or secret.
 */

describe('the logger', () => {
  let lines: { line: string, stream: 'stdout' | 'stderr' }[]
  let reset: () => void
  const written: LogWriter = (line, stream) => void lines.push({ line, stream })
  const last = () => JSON.parse(lines.at(-1)!.line) as Record<string, unknown>

  beforeEach(() => {
    lines = []
    reset = configureLog({ role: 'worker', format: 'json', level: 'info', write: written })
  })
  afterEach(() => reset())

  it('writes one JSON line with the time, level, message, role and version', () => {
    log.info('the queue is running', { jobs: 3, ok: true })
    expect(lines).toHaveLength(1)
    expect(lines[0]!.stream).toBe('stdout')
    expect(lines[0]!.line).not.toContain('\n')
    expect(last()).toEqual({ time: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/), level: 'info', msg: 'the queue is running', role: 'worker', version: SHADE_VERSION, jobs: 3, ok: true })
  })

  it('sends warnings and errors to stderr and drops what is below the level', () => {
    log.debug('too detailed')
    log.warn('slow')
    log.error('broken')
    expect(lines.map(({ stream }) => stream)).toEqual(['stderr', 'stderr'])
    configureLog({ level: 'debug' })
    log.debug('now it shows')
    expect(last()).toMatchObject({ level: 'debug', msg: 'now it shows' })
  })

  it('puts the request id of what is running on the line, and none outside a request', () => {
    log.info('outside')
    expect(last()).not.toHaveProperty('requestId')
    runWithRequestId('req-1', () => log.info('inside'))
    expect(last()).toMatchObject({ requestId: 'req-1' })
  })

  it('keeps the request id across awaits', async () => {
    await runWithRequestId('req-2', async () => {
      await new Promise(resolve => setTimeout(resolve, 5))
      log.info('later')
    })
    expect(last()).toMatchObject({ requestId: 'req-2' })
  })

  it('names the plugin on a plugin\'s logger and on its contexts (`ctx.log`)', () => {
    loggerFor('shop').info('order paid', { count: 1 })
    expect(last()).toMatchObject({ plugin: 'shop', msg: 'order paid', count: 1 })

    const base = { db: {}, actor: null, via: 'cli', log } as unknown as ServiceContext
    runWithRequestId('req-3', () => forPlugin(base, 'booking').log!.warn('slot taken'))
    expect(last()).toMatchObject({ plugin: 'booking', level: 'warn', requestId: 'req-3' })
    asPlugin(base, 'invoices').log!.info('sent')
    expect(last()).toMatchObject({ plugin: 'invoices' })
    // Core's own context has no plugin.
    base.log!.info('core')
    expect(last()).not.toHaveProperty('plugin')
  })

  it('keeps a field named like the line\'s own under `fields`', () => {
    loggerFor('shop').info('x', { plugin: 'other', msg: 'other', note: 1 })
    expect(last()).toMatchObject({ plugin: 'shop', msg: 'x', note: 1, fields: { plugin: 'other', msg: 'other' } })
  })

  describe('privacy (decision 0019 point 11.6)', () => {
    it('never prints fields named like a body, headers, a cookie, a token, a password, an email address, an address or a user', () => {
      log.info('request', {
        body: { name: 'Eva' },
        headers: { authorization: 'Bearer abc' },
        cookie: 'session=1',
        apiToken: 'shd_secret',
        password: 'hunter2',
        email: 'eva@example.org',
        ip: '203.0.113.7',
        clientIp: '203.0.113.7',
        accountId: 'u-1',
        query: '?a=1',
        route: '/api/v1/account/:plugin/*'
      })
      const line = last()
      for (const key of ['body', 'headers', 'cookie', 'apiToken', 'password', 'email', 'ip', 'clientIp', 'accountId', 'query']) expect(line[key]).toBe('[redacted]')
      expect(line.route).toBe('/api/v1/account/:plugin/*')
      expect(lines[0]!.line).not.toMatch(/Eva|hunter2|eva@|203\.0\.113|shd_secret/)
    })

    it('scrubs the message and every text: email addresses, IP addresses, query strings, tokens and credentials', () => {
      log.error('could not mail eva@example.org from 203.0.113.7 with Bearer abc.def', {
        detail: 'GET /form?token=1234&email=eva@example.org failed for https://user:secret@host.test/x',
        nested: { reason: 'key shd_abcdef123 refused', list: ['mollie live_abcdefghijklmnop1234'] }
      })
      const text = lines[0]!.line
      expect(text).not.toMatch(/eva@example|203\.0\.113|abc\.def|1234|secret@|shd_abcdef|live_abcdefghij/)
      expect(last()).toMatchObject({ msg: 'could not mail [email] from [ip] with Bearer [token]' })
    })

    it('writes an error as its name, message and stack, scrubbed', () => {
      log.error('failed', { error: new Error('no mail to eva@example.org') })
      const error = last().error as Record<string, string>
      expect(error.name).toBe('Error')
      expect(error.message).toBe('no mail to [email]')
      expect(error.stack).toContain('log.test.ts')
      expect(error.stack).not.toContain('eva@example.org')
    })

    it('keeps plugins\' lines to the same rules', () => {
      loggerFor('shop').info('customer eva@example.org paid', { customerEmail: 'eva@example.org', order: 'o-1' })
      expect(lines[0]!.line).not.toContain('eva@example.org')
      expect(last()).toMatchObject({ plugin: 'shop', customerEmail: '[redacted]', order: 'o-1' })
    })

    it('limits depth and size, and never throws', () => {
      const deep = { a: { b: { c: { d: { e: 1 } } } } }
      const circular: Record<string, unknown> = {}
      circular.self = circular
      expect(() => log.info('deep', { deep, circular, long: 'x'.repeat(10_000) })).not.toThrow()
      expect(lines).toHaveLength(1)
      expect((last().long as string).length).toBe(2000)
      expect(JSON.stringify(last().deep)).toContain('[…]')
    })
  })

  it('writes readable lines for development with SHADE_LOG_FORMAT=text', () => {
    configureLog({ format: 'text' })
    runWithRequestId('req-4', () => loggerFor('shop').info('order paid', { count: 2 }))
    expect(lines[0]!.line).toMatch(/^\S+ INFO {2}\[worker\] \[shop\] \(req-4\) order paid count=2$/)
  })
})

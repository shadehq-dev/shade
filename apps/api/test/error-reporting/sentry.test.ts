import { describe, expect, it, vi } from 'vitest'
import { SHADE_VERSION } from '@shadestack/core/services'
import type { ReportedError } from '@shadestack/core/services'
import { loadConfig, parseSentryDsn } from '../../src/config.ts'
import { createErrorReporter, createSentrySender, SENTRY_TIMEOUT_MS, stackFrames } from '../../src/error-reporting/sentry.ts'

const dsn = parseSentryDsn('https://0123456789abcdef@errors.example.org/7')!
const error: ReportedError = {
  groupId: 'g1', source: 'package:notes', level: 'error', plugin: 'notes', name: 'TypeError', message: 'Cannot read properties of undefined',
  stack: 'TypeError: Cannot read properties of undefined\n    at save (/app/plugins/notes/server.js:10:5)\n    at /app/node_modules/hono/index.js:3:9',
  requestId: 'req-1', version: '0.1.0', release: null, reported: 'server', occurrence: 'new'
}
const now = new Date('2026-11-11T10:00:00.000Z')

function capture() {
  const calls: { url: string, init: RequestInit }[] = []
  const fetchStub = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init! })
    return new Response('{}', { status: 200 })
  }) as unknown as typeof fetch
  return { calls, fetchStub }
}
const exceptionOf = (event: Record<string, unknown>) => (event.exception as { values: { type: string, value: string, stacktrace?: { frames: { filename: string }[] } }[] }).values[0]!
const lines = (call: { init: RequestInit }) => String(call.init.body).trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)

describe('the Sentry envelope sender (decision 0018 point 11.5)', () => {
  it('posts one event envelope with the auth header, to the project\'s envelope address', async () => {
    const { calls, fetchStub } = capture()
    await createSentrySender({ dsn, role: 'worker', environment: 'production', fetch: fetchStub, now: () => now })(error)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://errors.example.org/api/7/envelope/')
    expect(calls[0]!.init.method).toBe('POST')
    expect(calls[0]!.init.headers).toMatchObject({ 'x-sentry-auth': `Sentry sentry_version=7, sentry_key=0123456789abcdef, sentry_client=shade/${SHADE_VERSION}` })
    expect(calls[0]!.init.redirect).toBe('error')
    const [header, item, event] = lines(calls[0]!)
    expect(item).toEqual({ type: 'event' })
    expect(header!.event_id).toMatch(/^[0-9a-f]{32}$/)
    expect(header!.event_id).toBe(event!.event_id)
    expect(event).toMatchObject({
      level: 'error', platform: 'node', release: 'shade@0.1.0', environment: 'production', timestamp: now.getTime() / 1000,
      tags: { source: 'package:notes', plugin: 'notes', role: 'worker', request_id: 'req-1' }
    })
    expect(exceptionOf(event!)).toMatchObject({ type: 'TypeError', value: 'Cannot read properties of undefined' })
    // Oldest call first.
    expect(exceptionOf(event!).stacktrace!.frames.map(frame => frame.filename)).toEqual(['/app/node_modules/hono/index.js', '/app/plugins/notes/server.js'])
    expect(event!.extra).toBeUndefined()
  })

  it('carries only the group\'s fields: no user, request, server name or address', async () => {
    const { calls, fetchStub } = capture()
    await createSentrySender({ dsn, role: 'api', fetch: fetchStub, now: () => now })({ ...error, plugin: null, requestId: null, stack: null })
    const [, , event] = lines(calls[0]!)
    expect(Object.keys(event!).sort()).toEqual(['event_id', 'exception', 'level', 'platform', 'release', 'tags', 'timestamp'])
    expect(event!.tags).toEqual({ source: 'package:notes', role: 'api' })
  })

  it('sends a warning at Sentry’s warning level (decision 0018 point 2)', async () => {
    const { calls, fetchStub } = capture()
    await createSentrySender({ dsn, role: 'api', fetch: fetchStub, now: () => now })({ ...error, level: 'warning' })
    const [, , event] = lines(calls[0]!)
    expect(event!.level).toBe('warning')
  })

  it('sends a site error with its build’s release, the rest with SHADE’s version', async () => {
    const { calls, fetchStub } = capture()
    await createSentrySender({ dsn, role: 'api', fetch: fetchStub, now: () => now })({ ...error, source: 'site', plugin: null, reported: 'browser', release: 'site@2026-11-17.1' })
    const [, , event] = lines(calls[0]!)
    expect(event!.release).toBe('site@2026-11-17.1')
  })

  it('puts a stack it cannot parse in extra', async () => {
    expect(stackFrames('Error: x\nf@https://site.example/app.js:1:2')).toBeNull()
    const { calls, fetchStub } = capture()
    await createSentrySender({ dsn, role: 'api', fetch: fetchStub })({ ...error, stack: 'Error: x\nf@https://site.example/app.js:1:2' })
    const [, , event] = lines(calls[0]!)
    expect(event!.extra).toEqual({ stack: 'Error: x\nf@https://site.example/app.js:1:2' })
    expect(exceptionOf(event!).stacktrace).toBeUndefined()
  })

  it('throws when the endpoint refuses, and gives each call a timeout', async () => {
    const refusing = vi.fn(async () => new Response('no', { status: 403 })) as unknown as typeof fetch
    await expect(createSentrySender({ dsn, role: 'api', fetch: refusing })(error)).rejects.toThrow('answered 403')
    const { fetchStub, calls } = capture()
    await createSentrySender({ dsn, role: 'api', fetch: fetchStub })(error)
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal)
    expect(SENTRY_TIMEOUT_MS).toBe(5000)
  })

  it('drops errors past ten sends in flight', async () => {
    const pending = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch
    const send = createSentrySender({ dsn, role: 'api', fetch: pending })
    for (let index = 0; index < 10; index++) void send(error)
    await expect(send(error)).rejects.toThrow('dropped')
  })

  it('makes the port: no send without a DSN, the site setting either way', () => {
    const env = { DATABASE_URL: 'postgres://shade:shade@localhost:5432/shade', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:secret@redis:6379' }
    expect(createErrorReporter(loadConfig(env))).toEqual({ browserErrors: false })
    const reporter = createErrorReporter(loadConfig({ ...env, SHADE_ERROR_REPORTING_SITE: 'true', SHADE_ERROR_REPORTING_DSN: 'https://abcdefgh@errors.example.org/1' }))
    expect(reporter.browserErrors).toBe(true)
    expect(reporter.send).toBeTypeOf('function')
  })
})

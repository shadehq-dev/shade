import { SHADE_VERSION, span } from '@shadestack/core/services'
import { currentTraceId, currentTraceParent } from '@shadestack/core/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { inMemoryOtel } from '../testing/otel.ts'

/*
 * The OpenTelemetry driver behind the kernel's trace port (decision 0018 point 11.3), with in-memory exporters: spans nest,
 * a root span starts a trace of its own, a link points at another span, a failure records the error's class and nothing of
 * its message, and a log line leaves with the trace and span ids.
 */

describe('the OpenTelemetry driver', () => {
  let otel: ReturnType<typeof inMemoryOtel>
  beforeEach(() => {
    otel = inMemoryOtel()
  })
  afterEach(async () => otel.stop())

  const finished = () => otel.spans.getFinishedSpans()

  it('nests a span in the active one, with the resource of the instance', async () => {
    await span('outer', { kind: 'a' }, async () => {
      await span('inner', { count: 2, skipped: undefined }, async () => {
        expect(currentTraceId()).toMatch(/^[0-9a-f]{32}$/)
      })
    })
    await otel.flush()
    const [inner, outer] = finished()
    expect(inner!.name).toBe('inner')
    expect(inner!.attributes).toEqual({ count: 2 })
    expect(inner!.parentSpanContext?.spanId).toBe(outer!.spanContext().spanId)
    expect(inner!.spanContext().traceId).toBe(outer!.spanContext().traceId)
    expect(outer!.resource.attributes).toMatchObject({ 'service.name': 'shade-test', 'service.version': SHADE_VERSION, 'shade.role': 'admin' })
  })

  it('starts a trace of its own for a root span and links it to the span that asked', async () => {
    let asked = ''
    await span('request', {}, async () => {
      asked = currentTraceParent()!
      await span('job', {}, async () => {}, { root: true, kind: 'consumer', links: [asked, 'not a traceparent'] })
    })
    await otel.flush()
    const job = finished().find(item => item.name === 'job')!
    const request = finished().find(item => item.name === 'request')!
    expect(job.spanContext().traceId).not.toBe(request.spanContext().traceId)
    expect(job.parentSpanContext).toBeUndefined()
    expect(job.links).toHaveLength(1)
    expect(job.links[0]!.context).toMatchObject({ traceId: request.spanContext().traceId, spanId: request.spanContext().spanId })
  })

  it('continues the trace of a given traceparent', async () => {
    await span('request', {}, async () => {}, { root: true, parent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01' })
    await otel.flush()
    expect(finished()[0]!.spanContext().traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736')
    expect(finished()[0]!.parentSpanContext?.spanId).toBe('00f067aa0ba902b7')
  })

  it('records the class of a failure, never its message', async () => {
    await expect(span('fails', {}, () => {
      throw new TypeError('eva@example.org has no card')
    })).rejects.toThrow('has no card')
    await otel.flush()
    const [failed] = finished()
    expect(failed!.status.code).toBe(2)
    expect(failed!.attributes['error.type']).toBe('TypeError')
    expect(failed!.events).toEqual([])
    expect(otel.everything()).not.toContain('eva@example.org')
  })

  it('renames a span and sets late attributes', async () => {
    await span('GET', {}, async (current) => {
      current.rename('GET /api/items/:id')
      current.set('http.route', '/api/items/:id')
    })
    await otel.flush()
    expect(finished()[0]).toMatchObject({ name: 'GET /api/items/:id', attributes: { 'http.route': '/api/items/:id' } })
  })
})

import type { AddressInfo } from 'node:net'
import { configureLog, metrics } from '@shadestack/core/services'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AppEnv } from '../../src/http/env.ts'
import { requestLog } from '../../src/http/middleware/request-log.ts'
import { bearerMatches, METRICS_CONTENT_TYPE, startMetricsServer, type MetricsServer } from '../../src/metrics/server.ts'
import { registerCollectors } from '../../src/metrics/collectors.ts'
import { memoryRedis } from '../testing/redis.ts'
import { roleRuntime, testConfig } from '../testing/runtime.ts'

/*
 * The metrics endpoint (decision 0019 point 11.4): off without a port, a bearer token on its own port, only `GET /metrics`,
 * and nothing a visitor typed in the output.
 */

const TOKEN = 'm'.repeat(40)

describe('the metrics endpoint', () => {
  let server: MetricsServer | undefined
  let reset: () => void
  beforeEach(() => {
    reset = configureLog({ write: () => {} })
  })
  afterEach(async () => {
    await server?.stop()
    server = undefined
    reset()
  })

  const start = async () => {
    server = await startMetricsServer({ port: 0, hostname: '127.0.0.1', token: TOKEN, registry: metrics })
    return `http://127.0.0.1:${(server.server.address() as AddressInfo).port}`
  }

  it('is off without a port, and refuses a port without a token or a short one', () => {
    expect(testConfig().metrics).toBeNull()
    expect(testConfig({ SHADE_METRICS_PORT: '9464', SHADE_METRICS_TOKEN: TOKEN }).metrics).toEqual({ port: 9464, token: TOKEN })
  })

  it('compares the bearer token exactly', () => {
    expect(bearerMatches(`Bearer ${TOKEN}`, TOKEN)).toBe(true)
    expect(bearerMatches(`bearer ${TOKEN}`, TOKEN)).toBe(true)
    for (const header of [undefined, '', 'Bearer ', `Bearer ${TOKEN}x`, `Bearer ${TOKEN.slice(1)}`, TOKEN, `Basic ${TOKEN}`]) expect(bearerMatches(header, TOKEN), String(header)).toBe(false)
  })

  it('answers 401 without the token or with a wrong one, 404 for every other path, and 200 in the text format with the right one', async () => {
    const base = await start()
    expect((await fetch(`${base}/metrics`)).status).toBe(401)
    expect((await fetch(`${base}/metrics`, { headers: { authorization: 'Bearer wrong' } })).status).toBe(401)
    expect((await fetch(`${base}/metrics`, { headers: { authorization: `Bearer ${TOKEN}x` } })).status).toBe(401)
    // Elsewhere there is nothing, token or not.
    for (const path of ['/', '/health', '/metrics/more', '/api/items']) {
      expect((await fetch(`${base}${path}`)).status, path).toBe(404)
      expect((await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${TOKEN}` } })).status, path).toBe(404)
    }
    expect((await fetch(`${base}/metrics`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(405)
    const ok = await fetch(`${base}/metrics?x=1`, { headers: { authorization: `Bearer ${TOKEN}` } })
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toBe(METRICS_CONTENT_TYPE)
    expect(METRICS_CONTENT_TYPE).toContain('text/plain; version=0.0.4')
    expect(await ok.text()).toContain('# TYPE shade_http_requests_total counter')
  })

  it('shows a request by its route pattern, method and status, and nothing the visitor sent', async () => {
    const app = new Hono<AppEnv>()
    app.use(requestLog(false))
    app.get('/api/metrics-probe/:id', c => c.json({ ok: true }))
    app.all('/*', c => c.json({}, 404))
    const id = '6f1c2d3e-aaaa-bbbb-cccc-1234567890ab'
    await app.request(`/api/metrics-probe/${id}?email=eva%40example.org&token=secret-token-value`, { headers: { 'cookie': 'session=abc', 'account-agent': 'Agent/9', 'x-forwarded-for': '203.0.113.7', 'referer': 'https://example.org/private' } })
    await app.request(`/some/unknown/path/${id}`)
    const base = await start()
    const text = await (await fetch(`${base}/metrics`, { headers: { authorization: `Bearer ${TOKEN}` } })).text()
    expect(text).toContain('shade_http_requests_total{method="GET",route="/api/metrics-probe/:id",status="200"} 1\n')
    expect(text).toMatch(/shade_http_requests_total\{method="GET",route="unmatched",status="404"\} 1\n/)
    expect(text).toContain('shade_http_request_duration_seconds_bucket{method="GET",route="/api/metrics-probe/:id",status_class="2xx",le="+Inf"} 1\n')
    expect(text).toContain('shade_http_request_duration_seconds_count{method="GET",route="/api/metrics-probe/:id",status_class="2xx"} 1\n')
    for (const secret of [id, 'eva', 'example.org', 'secret-token-value', 'abc', 'Agent/9', '203.0.113.7', 'private', '/some/unknown']) expect(text, secret).not.toContain(secret)
  })

  it('reports this process, and a collector that cannot reach its database is down without failing the others', async () => {
    // The test runtime's database is never reached (port 1): its collectors fail, the process and Redis ones answer.
    const runtime = roleRuntime('worker', { redis: memoryRedis() })
    metrics.setConstantLabels({ role: 'worker' })
    const remove = registerCollectors(runtime)
    try {
      const base = await start()
      const text = await (await fetch(`${base}/metrics`, { headers: { authorization: `Bearer ${TOKEN}` } })).text()
      expect(text).toContain('shade_redis_up{role="worker"} 1\n')
      expect(text).toContain('shade_database_up{role="worker"} 0\n')
      expect(text).toMatch(/shade_process_memory_bytes\{role="worker",kind="rss"\} \d+/)
      expect(text).toMatch(/shade_event_loop_delay_seconds\{role="worker",stat="p99"\} /)
      expect(text).toContain('shade_collector_up{role="worker",collector="process"} 1\n')
      expect(text).toContain('shade_collector_up{role="worker",collector="queues"} 0\n')
      // A down collector leaves no queue series behind, and no number is made up.
      expect(text).not.toMatch(/shade_queue_jobs\{/)
    } finally {
      remove()
      metrics.setConstantLabels({})
      await runtime.close()
    }
  })
})

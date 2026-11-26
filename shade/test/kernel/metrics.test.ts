import { describe, expect, it } from 'vitest'
import { MetricsRegistry } from '../../kernel/metrics.ts'

/*
 * The metrics registry (decision 0018 point 11.4): the Prometheus text format (0.0.4), labels from fixed sets only, and
 * collectors that run at the scrape within a time limit.
 */

describe('the metrics registry', () => {
  it('writes counters and gauges with HELP and TYPE, escaping help and label values', async () => {
    const registry = new MetricsRegistry()
    const jobs = registry.counter({ name: 'x_jobs_total', help: 'Jobs\\ done.\nTwo lines.', labels: { queue: ['a "b"', 'c\\d', 'e\nf'] } })
    jobs.inc({ queue: 'a "b"' })
    jobs.inc({ queue: 'a "b"' }, 2)
    jobs.inc({ queue: 'c\\d' })
    jobs.inc({ queue: 'e\nf' })
    const up = registry.gauge({ name: 'x_up', help: 'Up.' })
    expect(await registry.render()).toContain('x_up 0\n')
    up.set(undefined, 1)
    const text = await registry.render()
    expect(text).toContain('# HELP x_jobs_total Jobs\\\\ done.\\nTwo lines.\n# TYPE x_jobs_total counter\n')
    expect(text).toContain('x_jobs_total{queue="a \\"b\\""} 3\n')
    expect(text).toContain('x_jobs_total{queue="c\\\\d"} 1\n')
    expect(text).toContain('x_jobs_total{queue="e\\nf"} 1\n')
    expect(text).toContain('# TYPE x_up gauge\nx_up 1\n')
    expect(text.endsWith('\n')).toBe(true)
  })

  it('counts up only, and lets a gauge go up and down, a metric without labels saying 0 until it has a number', async () => {
    const registry = new MetricsRegistry()
    const total = registry.counter({ name: 'x_total', help: 'Total.' })
    const open = registry.gauge({ name: 'x_open', help: 'Open.', labels: { kind: ['a', 'b'] } })
    total.inc(undefined, -1)
    total.inc(undefined, Number.NaN)
    expect(await registry.render()).toContain('# TYPE x_total counter\nx_total 0\n')
    total.inc()
    total.inc(undefined, 2)
    open.inc({ kind: 'a' })
    open.inc({ kind: 'a' }, 2)
    open.dec({ kind: 'a' })
    open.inc({ kind: 'b' })
    open.delete({ kind: 'b' })
    const text = await registry.render()
    expect(text).toContain('x_total 3\n')
    expect(text).toContain('# TYPE x_open gauge\nx_open{kind="a"} 2\n')
    expect(text).not.toContain('kind="b"')
    open.replace([{ labels: { kind: 'b' }, value: 5 }])
    expect(await registry.render()).toContain('# TYPE x_open gauge\nx_open{kind="b"} 5\n')
    open.reset()
    total.reset()
    expect(await registry.render()).toContain('x_total 0\n')
  })

  it('writes a histogram as cumulative buckets with +Inf, a sum and a count', async () => {
    const registry = new MetricsRegistry()
    const seconds = registry.histogram({ name: 'x_seconds', help: 'Time.', labels: { route: { max: 5 } }, buckets: [0.1, 1] })
    for (const value of [0.05, 0.1, 0.5, 5]) seconds.observe({ route: '/a' }, value)
    const text = await registry.render()
    expect(text).toContain('# TYPE x_seconds histogram\n')
    expect(text).toContain('x_seconds_bucket{route="/a",le="0.1"} 2\n')
    expect(text).toContain('x_seconds_bucket{route="/a",le="1"} 3\n')
    expect(text).toContain('x_seconds_bucket{route="/a",le="+Inf"} 4\n')
    expect(text).toContain('x_seconds_sum{route="/a"} 5.65\n')
    expect(text).toContain('x_seconds_count{route="/a"} 4\n')
    expect(() => registry.histogram({ name: 'x_bad', help: '', buckets: [1, 1] })).toThrow(/ascending/)
  })

  it('counts a label value outside its set as "other", whatever the set is', async () => {
    const registry = new MetricsRegistry()
    const live = new Set(['one'])
    const counter = registry.counter({
      name: 'x_total',
      help: 'x',
      labels: { list: ['a'], set: live, fn: () => ['p'], open: { max: 2 } }
    })
    counter.inc({ list: 'a', set: 'one', fn: 'p', open: '/one' })
    counter.inc({ list: 'eva@example.org', set: 'two', fn: 'q', open: '/two' })
    live.add('two')
    counter.inc({ list: 'a', set: 'two', fn: 'p', open: '/three' })
    counter.inc({ list: 'x'.repeat(101), set: 'one', fn: 'p', open: '/one' })
    counter.inc({ list: 'a', set: 'one', fn: 'p' })
    const text = await registry.render()
    expect(text).toContain('x_total{list="a",set="one",fn="p",open="/one"} 1\n')
    expect(text).toContain('x_total{list="other",set="other",fn="other",open="/two"} 1\n')
    // The set grew; the third distinct open value is over the cap; a label left out is "other".
    expect(text).toContain('x_total{list="a",set="two",fn="p",open="other"} 1\n')
    expect(text).toContain('x_total{list="other",set="one",fn="p",open="/one"} 1\n')
    expect(text).toContain('x_total{list="a",set="one",fn="p",open="other"} 1\n')
    expect(text).not.toContain('eva@example.org')
  })

  it('puts constant labels on every series and refuses names that are not Prometheus names', async () => {
    const registry = new MetricsRegistry()
    registry.setConstantLabels({ role: 'worker' })
    registry.counter({ name: 'x_total', help: 'x' }).inc()
    registry.counter({ name: 'y_total', help: 'y', labels: { a: ['b'] } }).inc({ a: 'b' })
    const text = await registry.render()
    expect(text).toContain('x_total{role="worker"} 1\n')
    expect(text).toContain('y_total{role="worker",a="b"} 1\n')
    expect(() => registry.counter({ name: '1bad', help: '' })).toThrow(/Prometheus name/)
    expect(() => registry.counter({ name: 'z_total', help: '', labels: { le: ['a'] } })).toThrow(/cannot be one/)
    expect(() => registry.gauge({ name: 'x_total', help: '' })).toThrow(/another kind/)
  })

  it('runs collectors at the scrape; a failing or slow one is down and empty, and does not fail the others', async () => {
    const registry = new MetricsRegistry()
    const good = registry.gauge({ name: 'x_good', help: 'g', labels: { k: ['a'] } })
    const bad = registry.gauge({ name: 'x_bad', help: 'b' })
    const slow = registry.gauge({ name: 'x_slow', help: 's' })
    bad.set(undefined, 7)
    registry.collector({ name: 'good', gauges: [good], collect: async set => void set(good, { k: 'a' }, 4) })
    registry.collector({ name: 'bad', gauges: [bad], collect: () => Promise.reject(new Error('database is down')) })
    registry.collector({ name: 'slow', gauges: [slow], timeoutMs: 10, collect: () => new Promise(() => {}) })
    const failures: string[] = []
    const text = await registry.render({ onError: collector => void failures.push(collector) })
    expect(text).toContain('x_good{k="a"} 4\n')
    // A failed collector leaves no stale number.
    expect(text).toContain('x_bad 0\n')
    expect(text).not.toContain('x_bad 7')
    expect(text).toContain('shade_collector_up{collector="good"} 1\n')
    expect(text).toContain('shade_collector_up{collector="bad"} 0\n')
    expect(text).toContain('shade_collector_up{collector="slow"} 0\n')
    expect(failures.sort()).toEqual(['bad', 'slow'])
  })

  it('removes a collector', async () => {
    const registry = new MetricsRegistry()
    const gauge = registry.gauge({ name: 'x_g', help: 'g' })
    const remove = registry.collector({ name: 'c', gauges: [gauge], collect: async set => void set(gauge, undefined, 1) })
    expect(await registry.render()).toContain('x_g 1\n')
    remove()
    expect(await registry.render()).not.toContain('collector="c"')
  })
})

import { describe, expect, it } from 'vitest'
import { baselineFailures, buildReport, formatReport, problems, seconds, since, summariseRoute, summariseStream } from '../../../scripts/deploy-update-check/report.mjs'

const good = (route: string, at: number) => ({ route, at, ms: 10, ok: true, status: 200 })
const bad = (route: string, at: number, status?: number, error?: string) => ({ route, at, ms: 5, ok: false, status, error })

/** A route answering every 200 ms for 10 s, except that it fails from 4 s to 5.8 s. */
function outage(route = 'admin page') {
  const samples = []
  for (let at = 0; at < 10_000; at += 200) samples.push(at >= 4000 && at < 5800 ? bad(route, at, at < 5000 ? 502 : 503) : good(route, at))
  return samples
}

describe('summariseRoute', () => {
  it('counts the failures by status or error, and finds the longest time without a good answer', () => {
    const summary = summariseRoute('admin page', [...outage(), good('other', 1)], 10_000)
    expect(summary.requests).toBe(50)
    expect(summary.failed).toBe(9)
    expect(summary.failures).toEqual({ 502: 5, 503: 4 })
    // From the answer at 3.8 s (done 3.81) to the one at 5.8 s (done 5.81).
    expect(summary.longestGapMs).toBe(2000)
  })

  it('names a connection error as it is', () => {
    const summary = summariseRoute('r', [good('r', 0), bad('r', 100, undefined, 'ECONNRESET'), bad('r', 200, undefined, 'ETIMEDOUT')], 300)
    expect(summary.failures).toEqual({})
    expect(summary.clientErrors).toEqual({ ECONNRESET: 1, ETIMEDOUT: 1 })
    expect(summary.failed).toBe(2)
  })

  it('counts the start and the end of the run, so a route that never answered has the whole run as its gap', () => {
    expect(summariseRoute('r', [bad('r', 0, 502), bad('r', 500, 502)], 4000).longestGapMs).toBe(4000)
    expect(summariseRoute('r', [good('r', 0), good('r', 100)], 5000).longestGapMs).toBe(4890)
  })

  it('keeps a refused connection with the server failures and a local error apart from them', () => {
    const summary = summariseRoute('r', [bad('r', 0, 502), bad('r', 100, undefined, 'ECONNREFUSED'), bad('r', 200, undefined, 'EMFILE')], 300)
    expect(summary.failures).toEqual({ 502: 1, ECONNREFUSED: 1 })
    expect(summary.clientErrors).toEqual({ EMFILE: 1 })
  })

  it('has no failure and a gap of the run for a route nobody asked', () => {
    expect(summariseRoute('r', [], 1000)).toEqual({ name: 'r', requests: 0, failed: 0, failures: {}, clientErrors: {}, longestGapMs: 1000 })
  })
})

describe('since and baselineFailures', () => {
  const samples = [bad('r', 500, 502), good('r', 1500), bad('r', 3500, 503), good('r', 6000)]

  it('leaves out what came before the settling and moves the rest to start at zero', () => {
    expect(since(samples, 1000).map(sample => sample.at)).toEqual([500, 2500, 5000])
    expect(summariseRoute('r', since(samples, 1000), 5500).failed).toBe(1)
  })

  it('finds the failures of the baseline window only', () => {
    expect(baselineFailures(samples, 1000, 4000)).toEqual([samples[2]])
    expect(baselineFailures(samples, 4000, 7000)).toEqual([])
  })
})

describe('summariseStream', () => {
  it('measures a reconnect from one stream\'s end to the next one\'s ready', () => {
    const summary = summariseStream([
      { openedAt: 0, readyAt: 10, endedAt: 9000 },
      { openedAt: 9500, readyAt: 11_200, endedAt: 20_000 },
      { openedAt: 20_500, readyAt: 20_520 }
    ])
    expect(summary).toMatchObject({ connections: 3, reconnects: 2, failedAttempts: 0, reconnectMs: [2200, 520], longestReconnectMs: 2200, stillOpen: true })
  })

  it('counts an attempt that got no stream as failed, without breaking the measure', () => {
    const summary = summariseStream([{ openedAt: 0, readyAt: 10, endedAt: 1000 }, { openedAt: 1500 }, { openedAt: 2000 }, { openedAt: 3000, readyAt: 3100 }])
    expect(summary).toMatchObject({ connections: 2, reconnects: 1, failedAttempts: 2, reconnectMs: [2100] })
  })

  it('is down at the end when the last stream ended, or the last attempts got nothing', () => {
    expect(summariseStream([{ openedAt: 0, readyAt: 10, endedAt: 1000 }]).stillOpen).toBe(false)
    expect(summariseStream([{ openedAt: 0, readyAt: 10, endedAt: 1000 }, { openedAt: 1500 }, { openedAt: 2000 }]).stillOpen).toBe(false)
  })

  it('has no reconnect for a stream that never ended', () => {
    expect(summariseStream([{ openedAt: 0, readyAt: 5 }])).toMatchObject({ reconnects: 0, longestReconnectMs: 0, stillOpen: true })
  })
})

const report = (overrides = {}) => buildReport({
  routes: ['admin page'],
  samples: outage(),
  windowMs: 10_000,
  stream: [{ openedAt: 0, readyAt: 10, endedAt: 4000 }, { openedAt: 4500, readyAt: 6500 }],
  upload: { finished: true, status: 201, ms: 11_000, bytes: 20_000_000, startedAt: 3000, startedBeforeRestartMs: 400 },
  update: { exitCode: 0, ms: 6000 },
  ...overrides
})

describe('problems', () => {
  it('only reports when no threshold is given', () => {
    expect(problems(report())).toEqual([])
  })

  it('names what breaks each threshold', () => {
    const found = problems(report({ upload: { finished: false, status: undefined, error: 'ECONNRESET', ms: 3000, bytes: 20_000_000, startedAt: 0, startedBeforeRestartMs: 100 } }), { maxFailed: 0, maxGapMs: 1500, maxReconnectMs: 2000, requireUpload: true })
    expect(found).toEqual([
      '9 failed requests (at most 0)',
      'admin page: no answer for 2.0 s (at most 1.5 s)',
      'the stream took 2.5 s to reconnect (at most 2.0 s)',
      'the upload did not finish (ECONNRESET)'
    ])
  })

  it('passes a run with nothing failed', () => {
    const clean = report({ samples: Array.from({ length: 50 }, (_, index) => good('admin page', index * 200)), stream: [{ openedAt: 0, readyAt: 10, endedAt: 4000 }, { openedAt: 4100, readyAt: 4300 }] })
    expect(problems(clean, { maxFailed: 0, maxGapMs: 2000, maxReconnectMs: 2000, requireUpload: true })).toEqual([])
  })

  it('fails a run whose update failed, whatever the thresholds', () => {
    expect(problems(report({ update: { exitCode: 1, ms: 100 } }))).toEqual(['shade update failed (exit 1)'])
  })

  it('fails an upload whose timing is unknown or that did not start before the restart, when the upload is required', () => {
    const upload = (startedBeforeRestartMs: number | null) => ({ finished: true, status: 201, ms: 40_000, bytes: 20_000_000, startedAt: 0, startedBeforeRestartMs })
    expect(problems(report({ upload: upload(null) }), { requireUpload: true })).toEqual(['the upload\'s timing is unknown: the admin\'s restart was not seen in the update\'s output'])
    expect(problems(report({ upload: upload(-5) }), { requireUpload: true })).toEqual(['the upload did not start before the old dash container was told to stop'])
    expect(problems(report({ upload: upload(250) }), { requireUpload: true })).toEqual([])
    expect(problems(report({ upload: { ...upload(50_000) } }), { requireUpload: true })).toEqual(['the upload finished before the old dash container was told to stop (raise --upload-seconds)'])
    // A run that only reports does not fail on it.
    expect(problems(report({ upload: upload(null) }))).toEqual([])
  })

  it('fails a stream that ended down, and one that was not checked only when required', () => {
    const down = report({ stream: [{ openedAt: 0, readyAt: 10, endedAt: 4000 }, { openedAt: 4500 }] })
    expect(problems(down)).toEqual(['the stream ended down: it was not open again when the probe stopped'])
    const skipped = report({ stream: null, skipped: { stream: 'none is reachable' } })
    expect(skipped.streamSkipped).toBe(true)
    expect(problems(skipped)).toEqual([])
    expect(problems(skipped, { requireStream: true })).toEqual(['the stream was not checked (none is reachable)'])
  })

  it('wants the upload to have run when it is required', () => {
    expect(problems(report({ upload: null }), { requireUpload: true })).toEqual(['the upload did not run'])
  })
})

describe('formatReport', () => {
  it('prints a row per route, the stream and the upload', () => {
    const text = formatReport(report())
    expect(text).toContain('shade update took 6.0 s and succeeded')
    expect(text).toMatch(/admin page\s+50\s+9\s+5 x 502, 4 x 503\s+2\.0 s/)
    expect(text).toContain('stream: 2 connection(s), 1 reconnect(s), longest 2.5 s')
    expect(text).toContain('upload: finished (20 MB, status 201, 11.0 s, started 400 ms before the old dash container was told to stop)')
  })

  it('warns in the report and the data that the stream was skipped, under --expect-zero only', () => {
    const warned = report({ stream: null, expectZero: true, skipped: { stream: 'none' } })
    expect(warned.streamSkipped).toBe(true)
    expect(warned.warnings).toHaveLength(1)
    expect(formatReport(warned)).toContain('warning: the stream was not checked')
    expect(report({ stream: null, skipped: { stream: 'none' } }).warnings).toEqual([])
  })

  it('names local errors apart from the server errors', () => {
    const text = formatReport(report({ samples: [good('admin page', 0), bad('admin page', 100, undefined, 'EMFILE')] }))
    expect(text).toContain('1 x EMFILE (client side?)')
  })

  it('says why a stream or an upload was skipped', () => {
    const text = formatReport(report({ stream: null, upload: null, skipped: { stream: 'none is reachable', upload: 'update never got there' } }))
    expect(text).toContain('stream: skipped, none is reachable')
    expect(text).toContain('upload: skipped, update never got there')
  })
})

describe('seconds', () => {
  it('writes milliseconds below a second and one decimal above', () => {
    expect(seconds(120)).toBe('120 ms')
    expect(seconds(1940)).toBe('1.9 s')
  })
})

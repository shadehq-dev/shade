// What the update check (scripts/deploy-update-check.mjs) makes of its probe: per route, the failed requests and the
// longest stretch without an answer; the stream's reconnects; the upload; and whether the numbers pass the thresholds.
// No Docker and no clock in here, so test/scripts/deploy-update-check/report.test.ts runs it on made-up records.

/**
 * One probed request: `route` (its name), `at` (ms since the probe began), `ms` (how long it took), and either `status`
 * (an answer, good or bad) or `error` (a connection error code or `ETIMEDOUT`). `ok` says whether the route took the answer.
 * @typedef {{ route: string, at: number, ms: number, ok: boolean, status?: number, error?: string }} Sample
 */

/** What a failed sample is called in the report: its status, or its error. */
export const failureLabel = sample => sample.error ?? String(sample.status)

/**
 * Errors that may come from the machine running the probe (a timeout, no free file or port, a reset on its own side)
 * rather than from the server. They are counted apart from HTTP statuses so noise on this machine is not read as
 * downtime, and still count as failed requests.
 */
export const CLIENT_SIDE_ERRORS = ['ETIMEDOUT', 'EMFILE', 'EADDRNOTAVAIL', 'ENOBUFS', 'ECONNRESET']
export const isClientSide = sample => sample.error !== undefined && CLIENT_SIDE_ERRORS.includes(sample.error)

/** The samples from `fromMs` on, their times moved so that `fromMs` is 0 (what the totals count; the warm-up before is left out). */
export const since = (samples, fromMs) => samples.filter(sample => sample.at >= fromMs).map(sample => ({ ...sample, at: sample.at - fromMs }))

/** The failed samples that began in `[fromMs, toMs)`: the baseline, which must be clean before the update starts. */
export const baselineFailures = (samples, fromMs, toMs) => samples.filter(sample => !sample.ok && sample.at >= fromMs && sample.at < toMs)

/**
 * One route's numbers. `windowMs` is how long the probe ran. The longest gap is the longest time between two good
 * answers (the probe's start and end count as one), so a route that never answered has a gap of the whole run.
 */
export function summariseRoute(name, samples, windowMs) {
  const own = samples.filter(sample => sample.route === name)
  const failures = {}
  const clientErrors = {}
  for (const sample of own) {
    if (sample.ok) continue
    const into = isClientSide(sample) ? clientErrors : failures
    into[failureLabel(sample)] = (into[failureLabel(sample)] ?? 0) + 1
  }
  const answers = own.filter(sample => sample.ok).map(sample => sample.at + sample.ms).sort((a, b) => a - b)
  let previous = 0
  let longestGapMs = 0
  for (const at of [...answers, windowMs]) {
    longestGapMs = Math.max(longestGapMs, at - previous)
    previous = at
  }
  return {
    name,
    requests: own.length,
    failed: own.filter(sample => !sample.ok).length,
    failures,
    clientErrors,
    longestGapMs: Math.round(longestGapMs)
  }
}

/**
 * The stream's numbers from its connections, in order: `{ openedAt, readyAt, endedAt }` (ms since the probe began; `readyAt`
 * is missing for an attempt that never got a stream) . A reconnect is the time from one stream's end to the next one's
 * `ready`; attempts that got nothing in between are counted as failed.
 */
export function summariseStream(connections) {
  const reconnectMs = []
  let failedAttempts = 0
  let lastEnd = null
  for (const connection of connections) {
    if (connection.readyAt === undefined) {
      failedAttempts++
      continue
    }
    if (lastEnd !== null) reconnectMs.push(Math.round(connection.readyAt - lastEnd))
    lastEnd = connection.endedAt ?? null
  }
  return { connections: connections.length - failedAttempts, reconnects: reconnectMs.length, failedAttempts, reconnectMs, longestReconnectMs: Math.max(0, ...reconnectMs), stillOpen: lastEnd === null && connections.some(connection => connection.readyAt !== undefined) && connections.at(-1).readyAt !== undefined }
}

/** Everything a run found. `stream` and `upload` are null when they were not run (with `skipped` saying why). */
export function buildReport({ routes, samples, windowMs, stream, upload, update, skipped = {}, expectZero = false }) {
  const streamSkipped = !stream
  return {
    windowMs: Math.round(windowMs),
    routes: routes.map(name => summariseRoute(name, samples, windowMs)),
    stream: stream ? summariseStream(stream) : null,
    upload: upload ?? null,
    update,
    skipped,
    streamSkipped,
    warnings: streamSkipped && expectZero ? ['the stream was not checked: core alone has no stream that opens without a plugin, so reconnects are untested (--require-stream makes this a failure)'] : []
  }
}

/**
 * What the report breaks, given thresholds: `maxFailed` (failed requests in total), `maxGapMs` (the longest gap on any
 * route), `maxReconnectMs`, `requireUpload` and `requireUpdate` (the update itself succeeded). A threshold that is
 * undefined is not checked, so with none the check only reports.
 */
export function problems(report, { maxFailed, maxGapMs, maxReconnectMs, requireUpload, requireStream, requireUpdate = true } = {}) {
  const found = []
  if (requireUpdate && report.update.exitCode !== 0) found.push(`shade update failed (exit ${report.update.exitCode})`)
  const failed = report.routes.reduce((sum, route) => sum + route.failed, 0)
  if (maxFailed !== undefined && failed > maxFailed) found.push(`${failed} failed requests (at most ${maxFailed})`)
  if (maxGapMs !== undefined) {
    for (const route of report.routes) if (route.longestGapMs > maxGapMs) found.push(`${route.name}: no answer for ${seconds(route.longestGapMs)} (at most ${seconds(maxGapMs)})`)
  }
  if (maxReconnectMs !== undefined && report.stream && report.stream.longestReconnectMs > maxReconnectMs) {
    found.push(`the stream took ${seconds(report.stream.longestReconnectMs)} to reconnect (at most ${seconds(maxReconnectMs)})`)
  }
  if (report.stream && !report.stream.stillOpen) found.push('the stream ended down: it was not open again when the probe stopped')
  if (requireStream && report.streamSkipped) found.push(`the stream was not checked (${report.skipped.stream ?? 'none was reachable'})`)
  if (requireUpload && report.upload) {
    // The point of the upload is to be in flight when the admin stops: when the restart was not seen, or the upload began after it, it proves nothing.
    if (report.upload.startedBeforeRestartMs === null || report.upload.startedBeforeRestartMs === undefined) found.push('the upload\'s timing is unknown: the admin\'s restart was not seen in the update\'s output')
    else if (report.upload.startedBeforeRestartMs <= 0) found.push('the upload did not start before the old dash container was told to stop')
    else if (report.upload.ms < report.upload.startedBeforeRestartMs) found.push('the upload finished before the old dash container was told to stop (raise --upload-seconds)')
  }
  if (requireUpload && report.upload && !report.upload.finished) found.push(`the upload did not finish (${report.upload.error ?? `status ${report.upload.status}`})`)
  if (requireUpload && !report.upload) found.push('the upload did not run')
  return found
}

/** `1.9 s`, or `120 ms` below a second. */
export function seconds(ms) {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`
}

/** The report as text for a terminal. */
export function formatReport(report) {
  const rows = report.routes.map(route => [
    route.name,
    String(route.requests),
    String(route.failed),
    [...Object.entries(route.failures).map(([label, count]) => `${count} x ${label}`), ...Object.entries(route.clientErrors).map(([label, count]) => `${count} x ${label} (client side?)`)].join(', ') || '-',
    seconds(route.longestGapMs)
  ])
  const header = ['route', 'requests', 'failed', 'failures', 'longest gap']
  const widths = header.map((title, column) => Math.max(title.length, ...rows.map(row => row[column].length)))
  const line = row => row.map((cell, column) => cell.padEnd(widths[column])).join('  ').trimEnd()
  const lines = [
    `Probe ran ${seconds(report.windowMs)}; shade update took ${seconds(report.update.ms)} and ${report.update.exitCode === 0 ? 'succeeded' : `failed (exit ${report.update.exitCode})`}.`,
    '',
    line(header),
    ...rows.map(line),
    ''
  ]
  if (report.stream) {
    const { stream } = report
    lines.push(`stream: ${stream.connections} connection(s), ${stream.reconnects} reconnect(s)${stream.reconnects ? `, longest ${seconds(stream.longestReconnectMs)} (${stream.reconnectMs.map(seconds).join(', ')})` : ''}, ${stream.failedAttempts} failed attempt(s)`)
  } else if (report.skipped.stream) {
    lines.push(`stream: skipped, ${report.skipped.stream}`)
  }
  if (report.upload) {
    const { upload } = report
    lines.push(`upload: ${upload.finished ? 'finished' : 'did not finish'} (${(upload.bytes / 1e6).toFixed(0)} MB, ${upload.status ? `status ${upload.status}` : upload.error ?? 'no answer'}, ${seconds(upload.ms)}, ${upload.startedBeforeRestartMs === null ? 'restart not seen' : `started ${seconds(upload.startedBeforeRestartMs)} before the old dash container was told to stop`})`)
  } else if (report.skipped.upload) {
    lines.push(`upload: skipped, ${report.skipped.upload}`)
  }
  for (const warning of report.warnings ?? []) lines.push('warning: ' + warning)
  return lines.join('\n')
}

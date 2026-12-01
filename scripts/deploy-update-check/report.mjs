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
 * One route's numbers. `windowMs` is how long the probe ran. The longest gap is the longest time between two good
 * answers (the probe's start and end count as one), so a route that never answered has a gap of the whole run.
 */
export function summariseRoute(name, samples, windowMs) {
  const own = samples.filter(sample => sample.route === name)
  const failures = {}
  for (const sample of own) if (!sample.ok) failures[failureLabel(sample)] = (failures[failureLabel(sample)] ?? 0) + 1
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
  return { connections: connections.length - failedAttempts, reconnects: reconnectMs.length, failedAttempts, reconnectMs, longestReconnectMs: Math.max(0, ...reconnectMs), stillOpen: lastEnd === null }
}

/** Everything a run found. `stream` and `upload` are null when they were not run (with `skipped` saying why). */
export function buildReport({ routes, samples, windowMs, stream, upload, update, skipped = {} }) {
  return {
    windowMs: Math.round(windowMs),
    routes: routes.map(name => summariseRoute(name, samples, windowMs)),
    stream: stream ? summariseStream(stream) : null,
    upload: upload ?? null,
    update,
    skipped
  }
}

/**
 * What the report breaks, given thresholds: `maxFailed` (failed requests in total), `maxGapMs` (the longest gap on any
 * route), `maxReconnectMs`, `requireUpload` and `requireUpdate` (the update itself succeeded). A threshold that is
 * undefined is not checked, so with none the check only reports.
 */
export function problems(report, { maxFailed, maxGapMs, maxReconnectMs, requireUpload, requireUpdate = true } = {}) {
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
  if (maxReconnectMs !== undefined && report.stream && report.stream.failedAttempts > 0 && report.stream.reconnects === 0) found.push('the stream never reconnected')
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
    Object.entries(route.failures).map(([label, count]) => `${count} x ${label}`).join(', ') || '-',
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
    lines.push(`upload: ${upload.finished ? 'finished' : 'did not finish'} (${(upload.bytes / 1e6).toFixed(0)} MB, ${upload.status ? `status ${upload.status}` : upload.error ?? 'no answer'}, ${seconds(upload.ms)}, started ${seconds(upload.startedBeforeRestartMs)} before the admin restarted)`)
  } else if (report.skipped.upload) {
    lines.push(`upload: skipped, ${report.skipped.upload}`)
  }
  return lines.join('\n')
}

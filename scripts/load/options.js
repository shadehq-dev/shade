/* global __ENV */
// What every load script shares: where the API is, how many virtual users for how long, and the percentiles reported.
// Run inside k6's Docker image (README.md); from there the host's API is at host.docker.internal.

export const BASE_URL = (__ENV.BASE_URL || 'http://host.docker.internal:4341').replace(/\/$/, '')

/** VUS virtual users (20 by default) for DURATION (30s by default). */
export const options = {
  vus: Number(__ENV.VUS || 20),
  duration: __ENV.DURATION || '30s',
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
  thresholds: { checks: ['rate>0.99'] }
}

/** Shows each named request's own durations in the summary (a threshold that always holds is what makes k6 print them). */
export const byName = (...names) => ({ ...options, thresholds: { ...options.thresholds, ...Object.fromEntries(names.map(name => [`http_req_duration{name:${name}}`, ['max>=0']])) } })

/** The value of an environment variable the script can't run without. */
export function required(name) {
  const value = __ENV[name]
  if (!value) throw new Error(`Set ${name} (README.md)`)
  return value
}

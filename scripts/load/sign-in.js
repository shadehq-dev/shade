/* global __ENV */
// The team's sign-in (POST /api/auth/login): a password check, a session and its cookie. Sign-in is rate limited per
// address and per account (apps/api/src/http/limits.ts), so a load test needs several accounts and, to count each
// virtual user as its own address, the instance's SHADE_PROXY_SECRET (README.md). Without them expect 429s. ORIGIN is
// the API's own address (SHADE_API_URL) when k6 reaches it by another name: sign-in refuses other origins.
import http from 'k6/http'
import { check } from 'k6'
import exec from 'k6/execution'
import { BASE_URL, byName, required } from './options.js'

export const options = byName('sign-in')

/** Accounts `<prefix>0@…` to `<prefix><ACCOUNTS - 1>@…`, all with PASSWORD: `perf-` and `shade.test` give `perf-0@shade.test`. */
const prefix = __ENV.EMAIL_PREFIX || 'perf-'
const domain = __ENV.EMAIL_DOMAIN || 'shade.test'
const accounts = Number(__ENV.ACCOUNTS || 1)
const password = required('PASSWORD')
const proxySecret = __ENV.PROXY_SECRET || ''

export default function () {
  const iteration = exec.scenario.iterationInTest
  const headers = { 'content-type': 'application/json', 'origin': __ENV.ORIGIN || BASE_URL }
  if (proxySecret) {
    headers['x-shade-proxy-secret'] = proxySecret
    headers['x-shade-client-ip'] = `10.${(iteration >> 16) & 255}.${(iteration >> 8) & 255}.${iteration & 255}`
  }
  const body = JSON.stringify({ email: `${prefix}${iteration % accounts}@${domain}`, password })
  const response = http.post(`${BASE_URL}/api/auth/login`, body, { headers, tags: { name: 'sign-in' } })
  check(response, { 'status 200': r => r.status === 200 })
}

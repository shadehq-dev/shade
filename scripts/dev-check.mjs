#!/usr/bin/env node
/*
 * `pnpm dev:check`: runs the real `pnpm dev`, waits until the API, the admin and the site answer, then stops them.
 * Fails when one has not answered within the time limit, with the last lines it printed. Catches a `pnpm dev` that
 * hangs without a word (as `tsx watch` did under pnpm's parallel runner) before someone sits waiting for it.
 *
 * Usage: pnpm dev:check [--timeout=120]
 */
import { spawn, spawnSync } from 'node:child_process'

const timeoutArg = process.argv.find(arg => arg.startsWith('--timeout='))
const timeoutMs = Number(timeoutArg?.split('=')[1] ?? 120) * 1000

/** What must answer. The API's health must be 200; the admin and site count as up on any HTTP answer. */
const apps = [
  { name: 'api', url: 'http://localhost:4000/health', mustBeOk: true },
  { name: 'admin', url: 'http://localhost:3000/', mustBeOk: false },
  { name: 'site', url: 'http://localhost:4321/', mustBeOk: false }
]

async function status(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'manual' })
    return response.status
  } catch {
    return null
  }
}

// A `pnpm dev` already running would make the check pass without testing anything.
for (const app of apps) {
  if (await status(app.url) !== null) {
    console.error(`[dev:check] Something already answers on ${app.url}. Stop your running \`pnpm dev\` first.`)
    process.exit(1)
  }
}

const output = []
// Its own process group off Windows, so stop() reaches every app it starts.
const child = spawn('pnpm', ['dev'], { shell: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] })
for (const stream of [child.stdout, child.stderr]) {
  stream.on('data', (chunk) => {
    output.push(...chunk.toString().split(/\r?\n/).filter(Boolean))
    if (output.length > 200) output.splice(0, output.length - 200)
  })
}
let exited = null
child.on('exit', (code) => {
  exited = code
})

/** Stops `pnpm dev` and everything it started (only that process tree). */
function stop() {
  if (exited !== null) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
  else {
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      child.kill('SIGTERM')
    }
  }
}
process.on('SIGINT', () => {
  stop()
  process.exit(130)
})

const started = Date.now()
const up = new Map()
while (Date.now() - started < timeoutMs && exited === null && up.size < apps.length) {
  for (const app of apps) {
    if (up.has(app.name)) continue
    const code = await status(app.url)
    if (code !== null && (!app.mustBeOk || code === 200)) {
      up.set(app.name, code)
      console.info(`[dev:check] ${app.name} answers ${code} after ${Math.round((Date.now() - started) / 1000)}s`)
    }
  }
  await new Promise(resolve => setTimeout(resolve, 1000))
}
stop()

if (up.size === apps.length) {
  console.info('[dev:check] pnpm dev starts every app.')
  process.exit(0)
}
const missing = apps.filter(app => !up.has(app.name)).map(app => app.name).join(', ')
const reason = exited !== null ? `pnpm dev exited (code ${exited})` : `no answer within ${timeoutMs / 1000}s`
console.error(`[dev:check] Not up: ${missing} (${reason}). Last output:\n${output.slice(-40).join('\n')}`)
process.exit(1)

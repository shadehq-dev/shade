#!/usr/bin/env node
/*
 * `pnpm dev:check`: runs the real `pnpm dev`, waits until the API and the admin answer, then stops them.
 * Fails when one has not answered within the time limit, with the last lines it printed. Catches a `pnpm dev` that
 * hangs without a word (as `tsx watch` did under pnpm's parallel runner) before someone sits waiting for it.
 *
 * Usage: pnpm dev:check [--timeout=120]
 */
import { spawn, spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** What must answer. The API's health must be 200; the admin counts as up on any HTTP answer. */
export const DEV_APPS = [
  { name: 'api', url: 'http://localhost:4000/health', mustBeOk: true },
  { name: 'admin', url: 'http://localhost:3000/', mustBeOk: false }
]

async function status(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'manual' })
    return response.status
  } catch {
    return null
  }
}

/**
 * Runs `command` (in a shell), waits until every app answers, then stops it and everything it started. Gives whether
 * they all came up, and a message saying why not, with the command's last lines.
 */
export async function devCheck({ command = 'pnpm dev', apps = DEV_APPS, timeoutMs = 120_000, pollMs = 1000, log = console.info } = {}) {
  // A `pnpm dev` already running would make the check pass without testing anything.
  for (const app of apps) {
    if (await status(app.url) !== null) return { ok: false, message: `Something already answers on ${app.url}. Stop your running \`pnpm dev\` first.` }
  }

  const output = []
  // Its own process group off Windows, so stop() reaches every app it starts.
  const child = spawn(command, { shell: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] })
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      output.push(...chunk.toString().split(/\r?\n/).filter(Boolean))
      if (output.length > 200) output.splice(0, output.length - 200)
    })
  }
  let exited = null
  const ended = new Promise(resolve => child.on('exit', (code) => {
    exited = code
    resolve()
  }))

  /** Stops the command and everything it started (only that process tree), and waits until it has. */
  async function stop() {
    if (exited !== null) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
    else {
      try {
        process.kill(-child.pid, 'SIGTERM')
      } catch {
        child.kill('SIGTERM')
      }
    }
    await ended
  }
  const interrupted = () => {
    void stop().then(() => process.exit(130))
  }
  process.once('SIGINT', interrupted)

  const started = Date.now()
  const up = new Map()
  while (Date.now() - started < timeoutMs && exited === null && up.size < apps.length) {
    for (const app of apps) {
      if (up.has(app.name)) continue
      const code = await status(app.url)
      if (code !== null && (!app.mustBeOk || code === 200)) {
        up.set(app.name, code)
        log(`[dev:check] ${app.name} answers ${code} after ${Math.round((Date.now() - started) / 1000)}s`)
      }
    }
    if (up.size < apps.length) await new Promise(resolve => setTimeout(resolve, pollMs))
  }
  // Whether it ended by itself, before being stopped.
  const exitedEarly = exited
  await stop()
  process.off('SIGINT', interrupted)

  if (up.size === apps.length) return { ok: true, message: `${command} starts every app.` }
  const missing = apps.filter(app => !up.has(app.name)).map(app => app.name).join(', ')
  const reason = exitedEarly !== null ? `${command} exited (code ${exitedEarly})` : `no answer within ${timeoutMs / 1000}s`
  return { ok: false, message: `Not up: ${missing} (${reason}). Last output:\n${output.slice(-40).join('\n')}` }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const timeoutArg = process.argv.find(arg => arg.startsWith('--timeout='))
  const result = await devCheck({ timeoutMs: Number(timeoutArg?.split('=')[1] ?? 120) * 1000 })
  if (result.ok) console.info(`[dev:check] ${result.message}`)
  else console.error(`[dev:check] ${result.message}`)
  process.exit(result.ok ? 0 : 1)
}

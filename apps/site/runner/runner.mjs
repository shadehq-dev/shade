// @ts-check
/**
 * The site runner (decision 0017, one image for every client): the site image holds the code, and this process
 * builds each client's site from their own CMS, in their own container.
 * - On start, and on every `POST /rebuild` (the CMS's deploy webhook), it runs the Astro build into a fresh folder,
 *   then switches `current` to it in one step: visitors never see a half-built site. Builds run one at a time; a
 *   rebuild asked for during a build runs once after it, however often it was asked.
 * - Caddy serves `current/client` (pages, assets, media) and passes islands and visitor routes on (Caddyfile.runner).
 * - The site's Node server of the current build (islands, /preview) starts at once with the previous build when the
 *   volume has one, and is restarted after each switch.
 * - `GET /health` reports the last build, with status 503 after a failed one (so the container shows unhealthy).
 *   The control port is internal; `/rebuild` needs SITE_REBUILD_TOKEN.
 * - After each build it reports the outcome to the CMS (`POST /api/v1/content/deploys/report`, with the site's build
 *   token), so the admin only says "Site up to date" once the new build is live.
 * Plain Node, no dependencies, so the image needs nothing extra.
 */
import { spawn } from 'node:child_process'
import { timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readdir, rename, rm, symlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'

/**
 * Runs `build` one at a time. A request while a build runs schedules exactly one more after it.
 * @param {{ build: () => Promise<void>, onError?: (error: unknown) => void }} options
 */
export function createBuildQueue(options) {
  /** @type {Promise<void> | null} */
  let running = null
  let again = false
  /** @type {{ builds: number, failures: number, lastError: string | null, lastBuiltAt: string | null }} */
  const state = { builds: 0, failures: 0, lastError: null, lastBuiltAt: null }

  async function loop() {
    do {
      again = false
      try {
        await options.build()
        state.builds++
        state.lastError = null
        state.lastBuiltAt = new Date().toISOString()
      } catch (error) {
        state.failures++
        state.lastError = error instanceof Error ? error.message : String(error)
        options.onError?.(error)
      }
    } while (again)
    running = null
  }

  return {
    /** Asks for a build; resolves when the build that includes this request is done. */
    request() {
      if (running) {
        again = true
        return running
      }
      running = loop()
      return running
    },
    get busy() {
      return running !== null
    },
    state
  }
}

/**
 * The `/health` answer: 200 while the last build succeeded (or none ran yet), 503 after a failed one.
 * @param {{ builds: number, lastError: string | null }} state
 * @param {boolean} busy
 */
export function healthOf(state, busy) {
  return { status: state.lastError ? 503 : 200, body: { ok: state.builds > 0 && !state.lastError, busy, ...state } }
}

/**
 * Tells the CMS how a build went. Never throws: a CMS that can't be reached only means the admin keeps waiting.
 * @param {{ apiUrl?: string, token?: string, fetch?: typeof fetch }} options
 * @param {{ ok: boolean, error?: string, startedAt: string }} report
 */
export async function reportBuild(options, report) {
  if (!options.apiUrl || !options.token) return false
  try {
    const response = await (options.fetch ?? fetch)(`${options.apiUrl.replace(/\/+$/, '')}/api/v1/content/deploys/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'authorization': `Bearer ${options.token}` },
      body: JSON.stringify(report.error ? { ...report, error: report.error.slice(0, 2000) } : report),
      signal: AbortSignal.timeout(10_000)
    })
    return response.ok
  } catch {
    return false
  }
}

/**
 * Constant-time comparison of the given token with the expected one.
 * @param {string | null | undefined} given
 * @param {string} expected
 */
export function tokenMatches(given, expected) {
  if (!expected || typeof given !== 'string') return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * The Astro CLI of the site, from its package's `bin` (its path changes between Astro versions).
 * @param {string} siteDir
 */
export function astroCli(siteDir) {
  const folder = join(siteDir, 'node_modules', 'astro')
  const { bin } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
  return join(folder, typeof bin === 'string' ? bin : bin.astro)
}

/**
 * The Node server of the build `current` points to, if there is one (the volume keeps builds across restarts).
 * @param {string} current
 */
export function serverOf(current) {
  const entry = join(current, 'server', 'entry.mjs')
  return existsSync(entry) ? entry : null
}

/**
 * Runs a command, resolving on exit code 0.
 * @param {string} command
 * @param {string[]} args
 * @param {import('node:child_process').SpawnOptions} options
 */
function run(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', ...options })
    child.on('error', reject)
    child.on('exit', code => code === 0 ? resolve(undefined) : reject(new Error(`${command} ${args.join(' ')} exited with ${code}`)))
  })
}

async function main() {
  const env = process.env
  const siteDir = env.SITE_DIR ?? '/app/apps/site'
  // Inside the site folder: the built Node server finds its packages in the site's node_modules from there.
  const buildsDir = env.SITE_BUILDS_DIR ?? join(siteDir, 'builds')
  const current = join(buildsDir, 'current')
  const token = env.SITE_REBUILD_TOKEN ?? ''
  const controlPort = Number(env.SITE_CONTROL_PORT ?? 8081)
  const serverPort = env.SITE_SERVER_PORT ?? '4321'
  const keep = Number(env.SITE_KEEP_BUILDS ?? 2)
  if (!token) console.warn('[runner] SITE_REBUILD_TOKEN is not set: /rebuild is refused')
  await mkdir(buildsDir, { recursive: true })

  /** @type {import('node:child_process').ChildProcess | null} */
  let server = null
  const startServer = () => {
    server?.kill('SIGTERM')
    server = spawn(process.execPath, [serverOf(current) ?? join(current, 'server', 'entry.mjs')], { stdio: 'inherit', env: { ...env, HOST: '127.0.0.1', PORT: serverPort } })
  }

  const report = { apiUrl: env.SHADE_API_URL, token: env.SHADE_API_TOKEN }

  async function build() {
    const startedAt = new Date().toISOString()
    try {
      await buildAndSwitch()
    } catch (error) {
      await reportBuild(report, { ok: false, error: error instanceof Error ? error.message : String(error), startedAt })
      throw error
    }
    if (!(await reportBuild(report, { ok: true, startedAt }))) console.warn('[runner] could not report the build to the CMS')
  }

  async function buildAndSwitch() {
    const target = join(buildsDir, `build-${Date.now()}`)
    console.info(`[runner] building into ${target}`)
    await run(process.execPath, [astroCli(siteDir), 'build'], { cwd: siteDir, env: { SITE_MEDIA_CACHE: join(buildsDir, 'media-cache'), ...env, SITE_OUT_DIR: target } })
    // Switch in one step: a new link next to the old one, then renamed over it.
    const next = `${current}-next`
    await rm(next, { force: true })
    await symlink(target, next, 'dir')
    await rename(next, current)
    startServer()
    // Caddy reads the new build's redirects (`redirects.caddy`) on reload; a failed reload keeps the old ones.
    await run('caddy', ['reload', '--config', join(siteDir, 'Caddyfile.runner'), '--adapter', 'caddyfile'], {})
      .catch(error => console.error('[runner] could not reload Caddy for the new redirects', error))
    // Keep the newest few builds (a rollback is a link away), remove older ones.
    const builds = (await readdir(buildsDir)).filter(name => name.startsWith('build-')).sort().reverse()
    await Promise.all(builds.slice(keep).map(name => rm(join(buildsDir, name), { recursive: true, force: true })))
    console.info('[runner] site switched to the new build')
  }

  const queue = createBuildQueue({ build, onError: error => console.error('[runner] build failed', error) })

  createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://runner')
    if (request.method === 'GET' && url.pathname === '/health') {
      const health = healthOf(queue.state, queue.busy)
      response.writeHead(health.status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(health.body))
      return
    }
    if (request.method === 'POST' && url.pathname === '/rebuild') {
      const given = url.searchParams.get('token') ?? request.headers.authorization?.replace(/^Bearer\s+/i, '')
      if (!tokenMatches(given, token)) {
        response.writeHead(401)
        response.end()
        return
      }
      void queue.request()
      response.writeHead(202, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ queued: true }))
      return
    }
    response.writeHead(404)
    response.end()
  }).listen(controlPort, () => console.info(`[runner] control on :${controlPort}`))

  // Caddy serves the builds; it starts at once (showing the previous build, if the volume has one), and so does that
  // build's Node server (islands, /preview), instead of waiting for the new build.
  if (serverOf(current)) startServer()
  const caddy = spawn('caddy', ['run', '--config', join(siteDir, 'Caddyfile.runner'), '--adapter', 'caddyfile'], { stdio: 'inherit' })
  caddy.on('exit', code => process.exit(code ?? 1))
  const stop = () => {
    server?.kill('SIGTERM')
    caddy.kill('SIGTERM')
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)

  await queue.request()
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('runner.mjs')) {
  main().catch((error) => {
    console.error('[runner]', error)
    process.exit(1)
  })
}

// The release smoke test of decision 0019: starts a built image with exactly the deployment template's
// settings (deploy/compose.yml: read-only filesystem, every capability dropped, no published ports, limits) and checks
// that SHADE works inside them: the admin and public container roles healthy and reaching Redis, security.txt, an
// idle connection kept open longer than a proxy keeps one, the admin's page, signing in, and an upload, which writes
// to the data volume and through sharp, and the About screen's NOTICE and third-party licences from the image; the
// content API on the public role, to a read token only, without the data API and MCP (decision 0002 point 3); then,
// while no worker runs, the admin's "background work is not running" error (decision 0019), and once the worker
// container starts, its health check (Redis and Postgres), that it serves nothing else, its process supervisor and the
// processes' worker thread entry loading within a process's default heap (decision 0010 point 16), and its heartbeat
// ending the error (decision 0002 point 3). A change that makes SHADE write outside its volumes fails here.
//
//   node scripts/deploy-smoke.mjs --image <image>     (or SHADE_IMAGE; build it with `docker build -f apps/api/Dockerfile .`)
//
// Everything runs inside the containers (`docker compose exec`), so nothing is published on the machine. The project
// is removed afterwards, its volumes included. Exit 0 when every check passed, 1 when one failed, 2 when it could
// not run.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { nameSuffix } from './test-slot.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const COMPOSE = `${root}deploy/compose.yml`
const SHADE_API_URL = 'http://admin.smoke.test'

const { values } = parseArgs({ options: { image: { type: 'string' }, keep: { type: 'boolean', default: false } } })
const image = values.image ?? process.env.SHADE_IMAGE
if (!image) {
  console.error('usage: node scripts/deploy-smoke.mjs --image <image> (or set SHADE_IMAGE)')
  process.exit(2)
}

const project = `shade-smoke${nameSuffix(undefined, '-')}`
const env = {
  ...process.env,
  SHADE_IMAGE: image,
  POSTGRES_PASSWORD: randomBytes(24).toString('hex'),
  REDIS_PASSWORD: randomBytes(24).toString('hex'),
  APP_SECRET: randomBytes(48).toString('base64'),
  SHADE_API_URL
}

/** Runs docker with the project's compose file; returns its result (stdout as text). */
function compose(args, options = {}) {
  return spawnSync('docker', ['compose', '-p', project, '-f', COMPOSE, ...args], { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options })
}

const failures = []
function check(name, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? `: ${detail}` : ''}`)
  if (!ok) failures.push(name)
}

/** Runs a script with Node inside a container; its stdout, parsed as JSON. */
function inside(service, script, input) {
  const result = compose(['exec', '-T', service, 'node', '--input-type=module', '-e', script], input === undefined ? {} : { input })
  if (result.status !== 0) throw new Error(`${service}: ${result.stderr || result.stdout}`)
  return JSON.parse(result.stdout.trim().split('\n').at(-1))
}

/** The settings a running container was started with (`docker inspect`). */
function inspect(service) {
  const id = compose(['ps', '-q', service]).stdout.trim()
  const result = spawnSync('docker', ['inspect', id], { encoding: 'utf8' })
  if (result.status !== 0 || !id) throw new Error(`Could not inspect ${service}: ${result.stderr}`)
  return JSON.parse(result.stdout)[0]
}

/** The hardening every API container has (the template's `x-api`), checked on the running container. */
function hardened(service) {
  const container = inspect(service)
  const host = container.HostConfig
  check(`${service}: read-only filesystem`, host.ReadonlyRootfs === true)
  check(`${service}: every capability dropped`, JSON.stringify(host.CapDrop) === '["ALL"]' && !host.CapAdd?.length, JSON.stringify(host.CapDrop))
  check(`${service}: no new privileges`, (host.SecurityOpt ?? []).some(option => /^no-new-privileges(:true)?$/.test(option)))
  check(`${service}: memory, CPU and process limits`, host.Memory > 0 && host.NanoCpus > 0 && host.PidsLimit > 0)
  check(`${service}: no published ports`, !Object.values(host.PortBindings ?? {}).some(bindings => bindings?.length))
  check(`${service}: runs as the node user`, container.Config.User === 'node', container.Config.User)
  const write = compose(['exec', '-T', service, 'sh', '-c', 'touch /app/smoke 2>&1; echo $?'])
  check(`${service}: cannot write outside its volumes`, write.stdout.trim().split('\n').at(-1) !== '0', write.stdout.trim())
}

/** Signs the admin in, inside the admin container, and asks whether background work runs (`GET /api/health/worker`). */
function backgroundWork(password) {
  return inside('admin', `
    const base = 'http://127.0.0.1:4000'
    const origin = ${JSON.stringify(SHADE_API_URL)}
    const password = (await new Promise(resolve => { let text = ''; process.stdin.on('data', d => text += d); process.stdin.on('end', () => resolve(text.trim())) }))
    const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ email: 'smoke@example.test', password }) })
    const cookie = login.headers.getSetCookie().map(line => line.split(';')[0]).join('; ')
    const status = await fetch(base + '/api/health/worker', { headers: { cookie } })
    console.log(JSON.stringify({ login: login.status, status: status.status, body: status.ok ? await status.json() : await status.text() }))
  `, `${password}\n`)
}

let status
try {
  // Everything but the worker first: the admin must say that background work is not running.
  const up = compose(['up', '-d', '--wait', '--wait-timeout', '180', '--no-build', 'postgres', 'redis', 'admin', 'public'], { stdio: ['ignore', 'inherit', 'inherit'] })
  check('the template starts without its worker, and every container is healthy', up.status === 0)
  if (up.status !== 0) throw new Error('not started')

  for (const service of ['admin', 'public']) hardened(service)
  const postgres = inspect('postgres')
  check('postgres: no published port', !Object.values(postgres.HostConfig.PortBindings ?? {}).some(bindings => bindings?.length))
  const redis = inspect('redis')
  check('redis: no published port', !Object.values(redis.HostConfig.PortBindings ?? {}).some(bindings => bindings?.length))
  check('redis: read-only filesystem, every capability dropped', redis.HostConfig.ReadonlyRootfs === true && JSON.stringify(redis.HostConfig.CapDrop) === '["ALL"]')
  const policy = compose(['exec', '-T', 'redis', 'valkey-cli', 'config', 'get', 'maxmemory-policy']).stdout.trim().split('\n').at(-1)
  check('redis: refuses writes when full instead of evicting (noeviction)', policy === 'noeviction', policy)
  const open = compose(['exec', '-T', 'redis', 'sh', '-c', 'VALKEYCLI_AUTH= valkey-cli ping 2>&1']).stdout.trim()
  check('redis: asks for its password', /NOAUTH/.test(open), open)

  const health = inside('public', 'const r = await fetch("http://127.0.0.1:4000/health"); console.log(JSON.stringify({ status: r.status, body: await r.json() }))')
  check('public: answers its health check as the public role', health.status === 200 && health.body.role === 'public', JSON.stringify(health))
  check('public: reaches Redis', health.body.checks.redis === 'up', JSON.stringify(health))
  const adminHealth = inside('admin', 'const r = await fetch("http://127.0.0.1:4000/health"); console.log(JSON.stringify({ status: r.status, body: await r.json() }))')
  check('admin: reaches Redis', adminHealth.status === 200 && adminHealth.body.checks.redis === 'up', JSON.stringify(adminHealth))
  const security = inside('public', 'const r = await fetch("http://127.0.0.1:4000/.well-known/security.txt"); console.log(JSON.stringify({ status: r.status, text: await r.text() }))')
  check('public: serves security.txt', security.status === 200 && /^Contact: /m.test(security.text), JSON.stringify(security))
  // A proxy keeps idle connections to the API open (Traefik 90 s, Caddy 2 minutes): the API must keep them longer, or a
  // request on a connection it is closing fails (apps/api/src/bootstrap/listen.ts). Node's own 5 s would close this one.
  const keepAlive = inside('public', `
    const { connect } = await import('node:net')
    const socket = connect(4000, '127.0.0.1')
    const answers = []
    let closed = false
    socket.on('data', chunk => answers.push(chunk.toString()))
    socket.on('close', () => { closed = true })
    const ask = () => socket.write('GET /health HTTP/1.1\\r\\nHost: localhost\\r\\nConnection: keep-alive\\r\\n\\r\\n')
    await new Promise(resolve => socket.once('connect', resolve))
    ask()
    await new Promise(resolve => setTimeout(resolve, 6500))
    const open = !closed
    if (open) ask()
    await new Promise(resolve => setTimeout(resolve, 1000))
    socket.destroy()
    console.log(JSON.stringify({ open, answers: answers.join('').split('HTTP/1.1 200').length - 1 }))
  `)
  check('public: keeps an idle connection open past Node\'s default 5 seconds', keepAlive.open && keepAlive.answers === 2, JSON.stringify(keepAlive))

  const password = randomBytes(18).toString('base64')
  const created = compose(['exec', '-T', 'admin', 'node', 'console/create-admin.mjs', '--email', 'smoke@example.test', '--name', 'Smoke', '--password-stdin'], { input: `${password}\n` })
  check('admin: create-admin makes the first admin', created.status === 0, created.stderr || created.stdout)

  // In the admin container: the admin's page, signing in, an upload (the data volume, sharp), and the file served.
  const flow = inside('admin', `
    const base = 'http://127.0.0.1:4000'
    const origin = ${JSON.stringify(SHADE_API_URL)}
    const out = {}
    out.page = (await fetch(base + '/')).status
    const password = (await new Promise(resolve => { let text = ''; process.stdin.on('data', d => text += d); process.stdin.on('end', () => resolve(text.trim())) }))
    const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ email: 'smoke@example.test', password }) })
    out.login = login.status
    const cookie = login.headers.getSetCookie().map(line => line.split(';')[0]).join('; ')
    const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')
    const form = new FormData()
    form.append('file', new Blob([pixel], { type: 'image/png' }), 'smoke.png')
    const upload = await fetch(base + '/api/media', { method: 'POST', headers: { cookie, origin }, body: form })
    out.upload = upload.status
    const media = upload.ok ? await upload.json() : { error: await upload.text() }
    out.uploadBody = upload.ok ? undefined : media
    const url = Array.isArray(media) ? media[0]?.url : undefined
    out.file = url ? (await fetch(base + new URL(url, origin).pathname)).status : null
    out.audit = (await fetch(base + '/api/audit', { headers: { cookie } })).status
    const about = await fetch(base + '/api/about', { headers: { cookie } })
    const aboutBody = about.ok ? await about.json() : {}
    out.about = { status: about.status, notice: typeof aboutBody.notice === 'string' && aboutBody.notice.startsWith('SHADE'), thirdParty: Array.isArray(aboutBody.thirdParty) ? aboutBody.thirdParty.length : null }
    // A read token and a build token, for the public role's content API below.
    const token = async kind => {
      const made = await fetch(base + '/api/tokens', { method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'smoke ' + kind, kind }) })
      return made.ok ? (await made.json()).raw : null
    }
    out.tokens = { read: await token('read'), build: await token('build') }
    out.mediaId = Array.isArray(media) ? media[0]?.id ?? null : null
    console.log(JSON.stringify(out))
  `, `${password}\n`)
  check('admin: serves the admin\'s page', flow.page === 200, JSON.stringify(flow))
  check('admin: signs the admin in', flow.login === 200, JSON.stringify(flow))
  check('admin: takes an upload into the data volume', flow.upload === 201, JSON.stringify(flow))
  check('admin: serves the uploaded file', flow.file === 200, JSON.stringify(flow))
  check('admin: reads the audit log', flow.audit === 200, JSON.stringify(flow))
  check('admin: the About screen has the NOTICE and third-party licences from the image (decision 0020)', flow.about?.status === 200 && flow.about.notice === true && flow.about.thirdParty > 0, JSON.stringify(flow.about))

  // The content API on the public role (decision 0002 point 3): a read token reads the site and the uploaded media
  // (answered as addresses; the public container has no data volume), a build token is refused, and the data API and
  // MCP are not there. The tokens reach the container on its standard input, never its command line.
  const content = inside('public', `
    const base = 'http://127.0.0.1:4000'
    const { read, build, mediaId } = JSON.parse(await new Promise(resolve => { let text = ''; process.stdin.on('data', d => text += d); process.stdin.on('end', () => resolve(text)) }))
    const get = (path, token) => fetch(base + path, token ? { headers: { authorization: 'Bearer ' + token } } : {})
    const site = await get('/api/v1/content/site', read)
    const media = await get('/api/v1/content/media?ids=' + mediaId, read)
    const mediaBody = media.ok ? await media.json() : null
    console.log(JSON.stringify({
      site: site.status,
      media: media.status,
      mediaUrl: Array.isArray(mediaBody) ? typeof mediaBody[0]?.url === 'string' : false,
      build: (await get('/api/v1/content/site', build)).status,
      none: (await get('/api/v1/content/site')).status,
      data: (await get('/api/v1/data/collections/posts', read)).status,
      mcp: (await fetch(base + '/api/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + read } })).status
    }))
  `, JSON.stringify({ ...flow.tokens, mediaId: flow.mediaId }))
  check('public: serves the content API to a read token (decision 0002 point 3)', content.site === 200 && content.media === 200 && content.mediaUrl === true, JSON.stringify(content))
  check('public: refuses the content API without a token or with a build token', content.none === 401 && content.build === 401, JSON.stringify(content))
  check('public: serves neither the data API nor MCP', content.data === 404 && content.mcp === 404, JSON.stringify(content))

  // No worker container yet: the admin's error on every screen (decision 0019; plugin platform design §4.1).
  const missing = backgroundWork(password)
  check('admin: says background work is not running while no worker heartbeat comes in', missing.status === 200 && missing.body.running === false, JSON.stringify(missing))

  const worker = compose(['up', '-d', '--wait', '--wait-timeout', '180', '--no-build', 'worker'], { stdio: ['ignore', 'inherit', 'inherit'] })
  check('the worker starts, and is healthy', worker.status === 0)
  if (worker.status !== 0) throw new Error('the worker did not start')
  hardened('worker')
  const workerHealth = inside('worker', 'const r = await fetch("http://127.0.0.1:4000/health"); console.log(JSON.stringify({ status: r.status, body: await r.json() }))')
  check('worker: answers its health check as the worker container role, reaching Redis and Postgres', workerHealth.status === 200 && workerHealth.body.role === 'worker' && workerHealth.body.checks.redis === 'up' && workerHealth.body.checks.database === 'up', JSON.stringify(workerHealth))
  const workerRoutes = inside('worker', `
    const out = {}
    for (const path of ['/', '/api/auth/me', '/api/v1/openapi.json', '/.well-known/security.txt', '/api/v1/user/forms', '/uploads/x.png']) out[path] = (await fetch('http://127.0.0.1:4000' + path)).status
    console.log(JSON.stringify(out))
  `)
  check('worker: serves nothing but /health', Object.values(workerRoutes).every(code => code === 404), JSON.stringify(workerRoutes))
  // Plugins' processes (decision 0010 point 16): the image has the worker thread entry, and it loads in a thread of
  // its own within a process's default heap, with the container's settings.
  const thread = inside('worker', `
    import { Worker } from 'node:worker_threads'
    const worker = new Worker('/app/process-thread.mjs', { workerData: {}, env: {}, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 64 } })
    let error = null
    worker.once('error', (failure) => { error = String(failure) })
    const code = await new Promise(resolve => worker.once('exit', resolve))
    console.log(JSON.stringify({ code, error }))
  `)
  check('worker: loads the processes\' worker thread entry in a thread within 64 MB', thread.code === 0 && thread.error === null, JSON.stringify(thread))
  // Its heartbeat is written as it starts: the admin's error ends.
  let running = null
  for (let attempt = 0; attempt < 10; attempt++) {
    running = backgroundWork(password)
    if (running.body?.running === true) break
    await new Promise(resolve => setTimeout(resolve, 3000))
  }
  check('admin: background work runs once the worker heartbeat comes in', running?.body?.running === true && typeof running.body.lastSeenAt === 'string', JSON.stringify(running))

  const logs = compose(['logs', '--no-color', 'admin', 'public', 'worker']).stdout
  check('worker: starts the process supervisor', /\[worker\] \S+: running \d+ process(es)?\b/.test(logs))
  const refused = logs.split('\n').filter(line => /EROFS|read-only file system|EACCES|permission denied/i.test(line))
  check('no write refused in the logs', !refused.length, refused.slice(0, 5).join(' | '))
  status = failures.length ? 1 : 0
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  status = failures.length ? 1 : 2
  const logs = compose(['logs', '--no-color', '--tail', '80'])
  console.error(logs.stdout)
} finally {
  if (!values.keep) compose(['down', '-v', '--remove-orphans'], { stdio: 'ignore' })
}
console.log(failures.length ? `\n${failures.length} check(s) failed: ${failures.join('; ')}` : status === 0 ? '\nEvery check passed.' : '')
process.exit(status)

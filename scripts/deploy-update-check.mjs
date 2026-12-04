// The update check: what `shade update` does to requests on a server of your own (deploy/server/shade, decision 0004
// point 13). It sets up the server profile in a throwaway Docker host, sends traffic through Caddy while `shade update`
// moves it to a second image, and reports what failed, per route.
//
//   node scripts/deploy-update-check.mjs --image <image>     (or SHADE_IMAGE; build it with `docker build -f apps/api/Dockerfile .`)
//     [--scenario update|two-public] [--small] [--json] [--keep] [--rate 20] [--settle 3] [--baseline 5] [--after 20] [--upload-seconds 40] [--no-upload]
//     [--expect-zero | --max-failed <n> --max-gap <seconds> --max-reconnect <seconds> --require-upload --require-stream]
//
// `--scenario two-public` leaves `shade update` out and tests the proxy alone, on the split profile: `public` is scaled to
// two containers, and under the probe the first is stopped, a new one starts beside the second, and then the second is
// stopped (what the start-then-stop update does to each role). The admin is not touched, so there is no upload.
//
// Without a threshold it only reports and exits 0 (1 when `shade update` itself failed), because an update is not
// zero-downtime yet; `--expect-zero` is the pass mark for when it is: no failed request, no stretch of two seconds
// without an answer, a stream back within two seconds and the upload finished. Exit 2 when the run could not be made.
//
// What runs where:
// - A Docker host of its own, the `docker:dind` image (privileged, with nothing of yours mounted), holds everything
//   but the probe: Pebble, a test ACME server, Caddy, Postgres, Valkey and SHADE's containers, installed by the real
//   `shade install` with Pebble as its ACME server, so Caddy fetches its certificates as on a real server.
// - The image to move to is the first one with one label added (`FROM <image>`), so the update changes the containers
//   and the Caddyfile's inputs stay as they are.
// - The probe runs here and talks to Caddy's port 443 through the one port the Docker host publishes. Nothing else of
//   the run is published, and nothing outside the Docker host is touched; it is removed afterwards with its volumes.
//
// The admin's password and the read token are made here and sent only to the server inside; they are never printed.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { baselineFailures, buildReport, formatReport, problems, since } from './deploy-update-check/report.mjs'
import { pool, send, startProbe, upload, watchStream } from './deploy-update-check/probe.mjs'
import { nameSuffix } from './test-slot.mjs'

/** Pinned: the Docker host the run happens in, and the test ACME server. */
const DIND_IMAGE = 'docker:29.9.3-dind'
const PEBBLE_IMAGE = 'ghcr.io/letsencrypt/pebble:2.10.3'
const API_DOMAIN = 'api.update-check.test'
const ADMIN_DOMAIN = 'admin.update-check.test'
/** 20 MB, just under the library's limit of 20 MiB for a document. */
const UPLOAD_BYTES = 20_000_000

const { values } = parseArgs({
  options: {
    'image': { type: 'string' },
    'scenario': { type: 'string', default: 'update' },
    'small': { type: 'boolean', default: false },
    'json': { type: 'boolean', default: false },
    'keep': { type: 'boolean', default: false },
    'rate': { type: 'string', default: '20' },
    'settle': { type: 'string', default: '3' },
    'baseline': { type: 'string', default: '5' },
    'after': { type: 'string', default: '20' },
    'upload-seconds': { type: 'string', default: '40' },
    'no-upload': { type: 'boolean', default: false },
    'expect-zero': { type: 'boolean', default: false },
    'max-failed': { type: 'string' },
    'max-gap': { type: 'string' },
    'max-reconnect': { type: 'string' },
    'require-upload': { type: 'boolean', default: false },
    'require-stream': { type: 'boolean', default: false }
  }
})
const image = values.image ?? process.env.SHADE_IMAGE
if (!image) {
  console.error('usage: node scripts/deploy-update-check.mjs --image <image> (or set SHADE_IMAGE)')
  process.exit(2)
}

if (!['update', 'two-public'].includes(values.scenario) || (values.scenario === 'two-public' && values.small)) {
  console.error('--scenario is update, or two-public (not with --small: it has no public container)')
  process.exit(2)
}
const twoPublic = values.scenario === 'two-public'
if (twoPublic) values['no-upload'] = true

const number = (flag, text) => {
  const value = Number(text)
  if (!Number.isFinite(value) || value < 0) {
    console.error(`--${flag} must be a number of at least 0, not "${text}"`)
    process.exit(2)
  }
  return value
}
/** Below this the probe's own gaps would hide the outage it is looking for. */
const MIN_RATE = 8
const rate = number('rate', values.rate)
const settleMs = number('settle', values.settle) * 1000
const baselineMs = number('baseline', values.baseline) * 1000
const afterMs = number('after', values.after) * 1000
const uploadSeconds = number('upload-seconds', values['upload-seconds'])
if (rate < MIN_RATE) {
  console.error(`--rate must be at least ${MIN_RATE} requests a second: a slower probe cannot see a gap of a second or two`)
  process.exit(2)
}
const optional = (flag, scale = 1) => values[flag] === undefined ? undefined : number(flag, values[flag]) * scale
const zero = values['expect-zero'] || twoPublic
if (values['no-upload'] && values['require-upload']) {
  console.error('--no-upload and --require-upload cannot be used together')
  process.exit(2)
}
const thresholds = {
  maxFailed: optional('max-failed') ?? (zero ? 0 : undefined),
  maxGapMs: optional('max-gap', 1000) ?? (zero ? 2000 : undefined),
  maxReconnectMs: optional('max-reconnect', 1000) ?? (zero ? 2000 : undefined),
  requireUpload: !values['no-upload'] && (values['require-upload'] || zero),
  requireStream: values['require-stream']
}

const host = `shade-update-check${nameSuffix(undefined, '-')}`
const log = message => console.error(message)

/** True once this run's Docker host exists: only then does cleanup remove it (a host kept by --keep is another run's). */
let owned = false
function removeHost() {
  if (!owned) return
  owned = false
  if (values.keep) log(`Kept the Docker host ${host}; remove it with: docker rm -f -v ${host}`)
  else docker(['rm', '-f', '-v', host], { stdio: 'ignore' })
}
// SIGTERM never fires on Windows (Node kills the process outright), so a run killed there leaves its host behind; the
// removal of a stale host of the same name at the start of the next run is the safety net. SIGBREAK is Ctrl-Break, SIGHUP a closed console.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
  process.on(signal, () => {
    removeHost()
    process.exit(130)
  })
}

/** Runs docker on this machine (not inside the Docker host). */
const docker = (args, options = {}) => spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...options })

/** Runs a command inside the Docker host; `input` goes to its standard input. */
function inside(args, { input, cwd, allowFail = false } = {}) {
  const result = docker(['exec', ...input === undefined ? [] : ['-i'], ...cwd ? ['-w', cwd] : [], host, ...args], input === undefined ? {} : { input })
  if (result.status !== 0 && !allowFail) throw new Error(`${args.slice(0, 3).join(' ')}: ${(result.stderr || result.stdout).trim().split('\n').slice(-6).join('\n')}`)
  return result
}

/** A file in the Docker host, written from here. */
const put = (path, text) => inside(['sh', '-c', `mkdir -p "$(dirname ${path})" && cat > ${path}`], { input: text })

/** The compose project of the server (what `shade` runs in /etc/shade). */
const compose = (args, options) => inside(['docker', 'compose', ...args], { cwd: '/etc/shade', ...options })

/** The two-public scenario, run inside the Docker host in the server's folder: two containers, each stopped under load, and a new one started beside the other. */
const TWO_PUBLIC = `
set -e
healthy() { for i in $(seq 1 120); do [ "$(docker compose ps public --format '{{.Health}}' | grep -c '^healthy$')" = "$1" ] && return 0; sleep 1; done; echo "public did not get to $1 healthy containers"; exit 1; }
up() { docker compose up -d --no-deps --no-recreate --scale public=2 public >/dev/null 2>&1; }
echo "Scaling public to two containers"
up; healthy 2; sleep 3
first=$(docker compose ps -q public | sed -n 1p); second=$(docker compose ps -q public | sed -n 2p)
echo "Stopping the first public container"
docker stop -t 40 $first >/dev/null; docker rm $first >/dev/null
sleep 3
echo "Starting a new public container beside the second"
up; healthy 2; sleep 3
echo "Stopping the second public container"
docker stop -t 40 $second >/dev/null; docker rm $second >/dev/null
sleep 3
echo "Done: one new container left"
healthy 1
`

async function until(what, seconds, attempt) {
  const limit = Date.now() + seconds * 1000
  for (;;) {
    const result = await attempt()
    if (result) return result
    if (Date.now() > limit) throw new Error(`${what} did not happen within ${seconds} seconds`)
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
}

/** Pebble and the trust Caddy needs in it, as the operator's own compose override (`shade update` never writes it). */
const PEBBLE_CONFIG = JSON.stringify({ pebble: { listenAddress: '0.0.0.0:14000', managementListenAddress: '0.0.0.0:15000', certificate: 'test/certs/localhost/cert.pem', privateKey: 'test/certs/localhost/key.pem', httpPort: 8080, tlsPort: 8443, ocspResponderURL: '', externalAccountBindingRequired: false } })
const OVERRIDE = `# The update check's own: Pebble as the ACME server, and Caddy trusting it. Docker's DNS answers both domains with Caddy.
services:
  pebble:
    image: ${PEBBLE_IMAGE}
    command: ['-config', '/pebble/config.json']
    environment:
      PEBBLE_VA_NOSLEEP: '1'
      PEBBLE_WFE_NONCEREJECT: '0'
    volumes:
      - ./pebble:/pebble:ro
    restart: unless-stopped
  caddy:
    environment:
      SSL_CERT_FILE: /pebble/pebble.minica.pem
    volumes:
      - ./pebble:/pebble:ro
    networks:
      default:
        aliases: [${API_DOMAIN}, ${ADMIN_DOMAIN}]
`

/** The sign-in, the read token and what the probe needs of the admin's page: made once, through Caddy like anyone's. */
async function prepare(port, agent) {
  const small = values.small
  const service = small ? 'shade' : 'admin'
  const password = randomBytes(18).toString('base64url')
  const created = compose(['exec', '-T', service, 'node', 'console/create-admin.mjs', '--email', 'check@example.test', '--name', 'Update check', '--password-stdin'], { input: `${password}\n`, allowFail: true })
  if (created.status !== 0) throw new Error('create-admin failed')
  const origin = `https://${ADMIN_DOMAIN}`
  const login = await send({ port, agent, domain: ADMIN_DOMAIN, path: '/api/auth/login', method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ email: 'check@example.test', password }) })
  if (login.status !== 200) throw new Error(`signing in answered ${login.status ?? login.error}`)
  const cookie = login.headers['set-cookie'].map(line => line.split(';')[0]).join('; ')
  const made = await send({ port, agent, domain: ADMIN_DOMAIN, path: '/api/tokens', method: 'POST', wantBody: true, headers: { cookie, origin, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'update check', kind: 'read' }) })
  if (made.status !== 200 && made.status !== 201) throw new Error(`making a read token answered ${made.status ?? made.error}`)
  const token = JSON.parse(made.body).raw
  const page = await send({ port, agent, domain: ADMIN_DOMAIN, path: '/', wantBody: true })
  const chunk = /(?:src|href)="(\/[^"]+\.js)"/.exec(page.body)?.[1]
  if (!chunk) throw new Error('the admin\'s page names no script to fetch')
  return { cookie, origin, token, chunk }
}

/** A stream a signed-in team member can open without a module: the presence stream of an entry, when the library has one. */
async function findStream(port, agent, session) {
  const reason = 'every stream is a plugin\'s route or needs an entry of a collection (the image has none), so none opens without a plugin'
  const headers = { cookie: session.cookie, origin: session.origin }
  const collections = await send({ port, agent, domain: ADMIN_DOMAIN, path: '/api/collections', wantBody: true, headers })
  if (collections.status !== 200) return { skipped: reason }
  let list
  try {
    list = JSON.parse(collections.body)
  } catch {
    return { skipped: reason }
  }
  for (const collection of Array.isArray(list) ? list : list.items ?? []) {
    const entries = await send({ port, agent, domain: ADMIN_DOMAIN, path: `/api/collections/${collection.slug}`, wantBody: true, headers })
    if (entries.status !== 200) continue
    let body
    try {
      body = JSON.parse(entries.body)
    } catch {
      continue
    }
    const first = (Array.isArray(body) ? body : body.items ?? body.entries ?? [])[0]
    if (!first?.id) continue
    const path = `/api/collections/${collection.slug}/${first.id}/presence`
    const probe = await send({ port, agent, domain: ADMIN_DOMAIN, path, headers: { ...headers, accept: 'application/json' } })
    if (probe.status === 200) return { path }
  }
  return { skipped: reason }
}

async function main() {
  // A host an earlier run left (killed, or kept with --keep) has this run's name: it goes first.
  docker(['rm', '-f', '-v', host], { stdio: 'ignore' })
  log(`Starting the Docker host (${DIND_IMAGE})...`)
  const run = docker(['run', '-d', '--privileged', '--name', host, '-e', 'DOCKER_TLS_CERTDIR=', '-p', '127.0.0.1::443', DIND_IMAGE])
  if (run.status !== 0) throw new Error(`could not start ${DIND_IMAGE}: ${run.stderr}`)
  owned = true
  await until('the Docker host starting', 90, async () => inside(['docker', 'info'], { allowFail: true }).status === 0)
  const mapped = docker(['port', host, '443/tcp']).stdout.trim().split('\n')[0]
  const port = Number(mapped.split(':').at(-1))
  if (!port) throw new Error(`no port published for the proxy: ${mapped}`)

  log(`Loading ${image} into it...`)
  await new Promise((resolve, reject) => {
    const save = spawn('docker', ['save', image], { stdio: ['ignore', 'pipe', 'inherit'] })
    const load = spawn('docker', ['exec', '-i', host, 'docker', 'load'], { stdio: ['pipe', 'ignore', 'inherit'] })
    save.stdout.pipe(load.stdin)
    save.on('error', reject)
    load.on('error', reject)
    load.on('close', code => code === 0 ? resolve() : reject(new Error('docker load failed')))
  })
  inside(['docker', 'tag', image, 'shade-update-check:from'])
  log('Building the image to move to (the same, with one label)...')
  inside(['docker', 'build', '-q', '-t', 'shade-update-check:to', '-'], { input: 'FROM shade-update-check:from\nLABEL org.shadehq.update-check=to\n' })

  log('Setting up Pebble and installing the server profile...')
  inside(['docker', 'pull', '-q', PEBBLE_IMAGE])
  inside(['sh', '-c', `docker create --name pebble-files ${PEBBLE_IMAGE} >/dev/null && mkdir -p /etc/shade/pebble && docker cp pebble-files:/test/certs/pebble.minica.pem /etc/shade/pebble/pebble.minica.pem && docker rm pebble-files >/dev/null`])
  put('/etc/shade/pebble/config.json', PEBBLE_CONFIG)
  put('/etc/shade/compose.override.yml', OVERRIDE)
  inside(['sh', '-c', 'docker run --rm shade-update-check:from cat /app/deploy/shade > /usr/local/bin/shade && chmod 755 /usr/local/bin/shade'])
  const installed = inside(['shade', 'install', '--api-domain', API_DOMAIN, '--admin-domain', ADMIN_DOMAIN, '--email', 'check@example.test', '--image', 'shade-update-check:from', '--acme-server', 'https://pebble:14000/dir', ...values.small ? ['--small'] : []], { allowFail: true })
  if (installed.status !== 0) throw new Error(`shade install failed:\n${installed.stderr}\n${installed.stdout.split('\n').slice(-15).join('\n')}`)

  const agent = pool()
  log('Waiting for Caddy to answer with a certificate...')
  await until('Caddy answering', 180, async () => (await send({ port, agent, domain: ADMIN_DOMAIN, path: '/health' })).status !== undefined)
  await until('the admin being healthy', 120, async () => (await send({ port, agent, domain: ADMIN_DOMAIN, path: '/health' })).status === 200)
  const session = await prepare(port, agent)
  const stream = await findStream(port, agent, session)

  const routes = [
    { name: 'content API (public)', domain: API_DOMAIN, path: '/api/v1/content/site', headers: { authorization: `Bearer ${session.token}` }, ok: status => status === 200 },
    { name: 'admin page', domain: ADMIN_DOMAIN, path: '/', ok: status => status === 200 },
    { name: 'admin chunk', domain: ADMIN_DOMAIN, path: session.chunk, ok: status => status === 200 },
    { name: 'error report (POST)', domain: API_DOMAIN, path: '/api/v1/account/errors', method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', ok: status => status !== 404 && status < 500 }
  ]
  const probe = startProbe({ port, routes, rate, agent })
  const watch = stream.path ? watchStream({ port, domain: ADMIN_DOMAIN, path: stream.path, headers: { cookie: session.cookie, origin: session.origin }, agent, now: probe.now }) : null
  log(`Probing ${rate} requests a second: ${settleMs / 1000} s to settle, then ${baselineMs / 1000} s as the baseline...`)
  await new Promise(resolve => setTimeout(resolve, settleMs + baselineMs))
  // The update starts only on a clean baseline: a failure here is the probe's or the setup's, not the update's.
  const unclean = baselineFailures(probe.peek(), settleMs, settleMs + baselineMs)
  if (unclean.length) throw new Error(`probe not clean: ${unclean.length} request(s) failed before the update (${[...new Set(unclean.map(sample => `${sample.route}: ${sample.error ?? sample.status}`))].join('; ')})`)

  log('Running shade update...')
  const began = probe.now()
  let uploadRun = null
  let restartAt = null
  const startUpload = () => {
    uploadRun = upload({ port, domain: ADMIN_DOMAIN, cookie: session.cookie, origin: session.origin, bytes: UPLOAD_BYTES, seconds: uploadSeconds, agent, now: probe.now })
  }
  const update = twoPublic
    ? spawn('docker', ['exec', '-w', '/etc/shade', host, 'sh', '-c', TWO_PUBLIC], { stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn('docker', ['exec', host, 'shade', 'update', '--image', 'shade-update-check:to'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const watchLine = (line) => {
    log(`  | ${line}`)
    // The upload starts when the new admin container starts, and is paced to outlast its start-up, so it is already running when the old one is told to stop and crosses that container's drain and grace period.
    if (!values['no-upload'] && !uploadRun && /Updating (admin|shade): starting the new container/.test(line)) startUpload()
    if (restartAt === null && /Stopping the old (admin|shade)/.test(line)) restartAt = probe.now()
  }
  createInterface({ input: update.stdout }).on('line', watchLine)
  createInterface({ input: update.stderr }).on('line', watchLine)
  const exitCode = await new Promise(resolve => update.on('close', resolve))
  const updateMs = probe.now() - began
  log(`shade update ended (exit ${exitCode}); probing ${afterMs / 1000} s more...`)
  await new Promise(resolve => setTimeout(resolve, afterMs))
  const uploadResult = uploadRun ? await uploadRun : null
  watch?.stop()
  const { samples, windowMs } = await probe.stop()
  // Null when the output never showed the restart: the report then says the upload's timing is unknown.
  if (uploadResult) uploadResult.startedBeforeRestartMs = restartAt === null ? null : restartAt - uploadResult.startedAt

  return buildReport({
    routes: routes.map(route => route.name),
    // Only what came after the settling counts.
    samples: since(samples, settleMs),
    windowMs: windowMs - settleMs,
    expectZero: zero,
    stream: watch ? watch.connections() : null,
    upload: uploadResult,
    update: { exitCode, ms: updateMs },
    skipped: { ...stream.skipped ? { stream: stream.skipped } : {}, ...uploadRun ? {} : { upload: values['no-upload'] ? 'switched off with --no-upload' : 'shade update never reached the admin' } }
  })
}

let report = null
try {
  report = await main()
} catch (error) {
  log(error instanceof Error ? error.message : String(error))
  const logs = docker(['exec', host, 'sh', '-c', 'cd /etc/shade 2>/dev/null && docker compose logs --no-color --tail 30 2>&1'])
  if (logs.stdout) log(logs.stdout)
} finally {
  removeHost()
}
if (!report) process.exit(2)

const found = problems(report, thresholds)
if (values.json) console.log(JSON.stringify({ ...report, thresholds, problems: found }, null, 2))
else {
  console.log(formatReport(report))
  console.log(found.length ? `\n${found.length} problem(s):\n${found.map(line => `- ${line}`).join('\n')}` : '\nNo problem against the thresholds given.')
}
process.exit(found.length ? 1 : 0)

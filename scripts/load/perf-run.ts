// The timed calls of `pnpm perf` for one instance size (README.md), run in the Linux container by `perf.mjs`.
//
// Each call is made RUNS times (once before to warm it), between two marker statements (`select 'PBM <n>'`) in the
// instance's database. Its log (`log_statement = all` on that database only) then holds exactly the statements the call
// made, which `perf.mjs` counts from Postgres's own log: the same method as the 14 November review's, with no code of
// SHADE changed for it. This script prints nothing but writes `<OUT>/<scale>.json`: for each call its times and the
// marker numbers.
//
// What it asks, by area: the hot paths of the 14 November review (full size only), then the items the 1 December
// evaluation flagged: referrer scans, counting on writes, the module manager, privacy, retention, the publish lock, the
// cache, mailing lists, search and the content API's repeated read.
import { readFileSync, writeFileSync } from 'node:fs'
import { createDb } from '../../shade/exports/db.ts'
import { createLocalFiles, createPreviewTokens, createVault, log, SYSTEM_ACTOR_ID, trace, type ServiceContext } from '../../shade/exports/core.ts'
import { resetPermissions } from '../../shade/exports/testing.ts'
import { loadDevModules } from '../../shade/exports/installed.ts'
import { findReferrers } from '../../shade/modules/content/entries/server/refs.ts'
import { moduleKv } from '../../shade/modules/kv/kv/server/kv.ts'
import { moduleFiles } from '../../shade/modules/files/files/server/files.ts'
import { hasCapability } from '../../shade/modules/packages/packages/server/capabilities.ts'
import { moduleFetch, stubModuleNetwork } from '../../shade/modules/packages/packages/server/network.ts'
import { followPublicPaths } from '../../shade/modules/content/paths/server/moves.ts'
import { getUsage } from '../../shade/modules/operations/limits/server/limits.ts'
import { listBulkLists } from '../../shade/modules/business/mailing-lists/server/lists.ts'
import { sendBulkEmail } from '../../shade/modules/business/mailing-lists/server/subscriptions.ts'
import { forModule } from '../../shade/kernel/context.ts'
import { registerE2eModules, type E2eModule } from '../../e2e/modules.ts'
import { FIXTURE_PLUGINS, PLUGIN_FOLDERS, instanceName, seedInstance, sqlOn, startApi, type InstanceInfo } from './seed.ts'

const scale = Number(process.env.SCALE ?? 1)
const RUNS = Number(process.env.RUNS ?? 5)
const OUT = process.env.OUT ?? '/out'
const PROXY_SECRET = 'perf-proxy-secret-perf-proxy-secret-0123456789'
const PORT = 4341

const name = instanceName(scale)
let info: InstanceInfo
try {
  if (process.env.REUSE !== '1') throw new Error('seed')
  info = JSON.parse(readFileSync(`/cache/instance-${name}.json`, 'utf8')) as InstanceInfo
  console.error(`[perf] reusing the ${name} instance`)
} catch {
  console.error(`[perf] seeding the ${name} instance`)
  info = await seedInstance(name, scale)
}

// ── The database: its statement log on, and a connection for the markers ─────────────────────────────────────────────
const server = process.env.SHADE_TEST_DATABASE_URL!
const databaseName = new URL(info.databaseUrl).pathname.slice(1)
const admin = createDb(server, { max: 1 })
await sqlOn(admin)(`alter database "${databaseName}" set log_statement = 'all'`)
await admin.$client.end()
const db = createDb(info.databaseUrl, { max: 4 })
const raw = sqlOn(db)
const marker = createDb(info.databaseUrl, { max: 1 })
const markRaw = sqlOn(marker)

// ── The API: one process, role `all`, as the small profile runs it ───────────────────────────────────────────────────
// Roles `admin` and `public` (an instance's two serving roles), without a worker: its background work would add its own
// statements to every call's window. `public` answers the module routes of visitors (the cart).
const environment = { SHADE_PROXY_SECRET: PROXY_SECRET, SHADE_LIMIT_ENTRIES: '1000000' }
const { child } = await startApi(info, PORT, 'admin', environment)
const { child: publicChild } = await startApi(info, PORT + 1, 'public', environment)
const publicBase = `http://127.0.0.1:${PORT + 1}`
const base = `http://127.0.0.1:${PORT}`
let ip = 0
const clientIp = () => `10.1.${(++ip >> 8) & 255}.${ip & 255}`
const readHeaders = { authorization: `Bearer ${info.token}` }
// The load test talks to the instance it started itself, on 127.0.0.1 (`base` above).
// nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request
const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'origin': info.apiUrl, 'x-shade-proxy-secret': PROXY_SECRET, 'x-shade-client-ip': clientIp() }, body: JSON.stringify(info.admin) })
if (login.status !== 200) throw new Error(`The admin could not sign in (${login.status})`)
const adminHeaders = { cookie: login.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; '), origin: info.apiUrl }

/** A call to the API; the body is read to the end, so the time includes it. */
async function call(method: string, path: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number, bytes: number, headers: Headers, text: string }> {
  const response = await fetch(`${path.startsWith('/api/v1/account/') ? publicBase : base}${path}`, { method, headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const text = await response.text()
  return { status: response.status, bytes: text.length, headers: response.headers, text }
}

// ── In-process context for the services a module or a script calls (the modules registered as the API has them) ─────
resetPermissions()
const folders = [...PLUGIN_FOLDERS, ...FIXTURE_PLUGINS]
const loaded = (await loadDevModules(folders)).map(({ plugin, dir }) => ({ plugin, dir }) as unknown as E2eModule)
await registerE2eModules(loaded)
const seedCtx: ServiceContext = {
  db,
  actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Perf' },
  via: 'cli',
  files: createLocalFiles({ root: '/work/uploads', publicBaseUrl: `${info.apiUrl}/uploads` }),
  rebuild: { request: () => {}, flush: async () => {} },
  log,
  trace,
  vault: createVault(info.appSecret, 'shade:plugin-settings'),
  previews: createPreviewTokens(info.appSecret)
}
const as = (plugin: string) => forModule(seedCtx, plugin)

// ── Measuring ────────────────────────────────────────────────────────────────────────────────────────────────────────
interface Sample {
  /** Calls inside each run (a send of messages): the table shows one call's time and statements. */
  per?: number
  area: string
  item: string
  scale: number
  /** The marker numbers of each run (the statements between them are the call's) and its time. */
  runs: { ms: number, from: number, to: number, status?: number, bytes?: number }[]
  note?: string
}
const samples: Sample[] = []
let sequence = 0
const mark = async (): Promise<number> => {
  const n = ++sequence
  await markRaw(`select 'PBM ${name}:${n}'`)
  return n
}

/** Times `work` `runs` times after one warm-up, each between two markers; `before` and `after` are not counted. */
async function measure(area: string, item: string, work: (run: number) => Promise<{ status?: number, bytes?: number } | undefined>, options: { runs?: number, warm?: boolean, before?: (run: number) => Promise<unknown>, after?: (run: number) => Promise<unknown>, note?: string } = {}): Promise<Sample> {
  const runs = options.runs ?? RUNS
  const sample: Sample = { area, item, scale, runs: [], ...(options.note ? { note: options.note } : {}) }
  const total = runs + (options.warm === false ? 0 : 1)
  for (let run = 0; run < total; run++) {
    await options.before?.(run)
    const from = await mark()
    const started = performance.now()
    const result = await work(run)
    const ms = performance.now() - started
    const to = await mark()
    await options.after?.(run)
    if (options.warm === false || run > 0) sample.runs.push({ ms: Math.round(ms * 10) / 10, from, to, ...(result ?? {}) })
  }
  samples.push(sample)
  console.error(`[perf] ${area} / ${item}: ${sample.runs.map(run => `${run.ms} ms`).join(', ')}`)
  return sample
}
/** A measured step with nothing to report but its time. */
const only = (work: (run: number) => Promise<unknown>) => async (run: number): Promise<undefined> => {
  await work(run)
}
const http = (method: string, path: string, headers: Record<string, string>, body?: unknown) => async () => {
  const { status, bytes } = await call(method, path, headers, body)
  return { status, bytes }
}

const sample = info.sample
// What the two serving roles ask of the database with nobody asking them: the noise inside every call's count.
await measure('Idle', 'Statements in 5 s with no request (admin and public roles, no worker)', only(() => new Promise(resolve => setTimeout(resolve, 5000))), { runs: 3, warm: false })
const K = 'Hot paths'
const content = '/api/v1/content'

// ── The 14 November table (full size only) ──────────────────────────────────────────────────────────────────────────
if (scale === 1) {
  const slugAt = (run: number) => `bericht-${100 + run * 7}`
  await measure(K, 'Content API: posts, 20 a page', http('GET', `${content}/collections/website-posts?perPage=20`, readHeaders))
  await measure(K, 'Content API: posts, 100 a page (page 40)', http('GET', `${content}/collections/website-posts?perPage=100&page=40`, readHeaders))
  await measure(K, 'Content API: products with depth=1', http('GET', `${content}/collections/commerce-products?perPage=20&depth=1`, readHeaders))
  await measure(K, 'Content API: one post by slug', async run => http('GET', `${content}/collections/website-posts/${slugAt(run)}`, readHeaders)())
  await measure(K, 'Content API: one post by slug, English', async run => http('GET', `${content}/collections/website-posts/post-${100 + run * 7}?locale=en`, readHeaders)())
  await measure(K, 'Content API: list with search', http('GET', `${content}/collections/website-posts?search=werkplaats&perPage=20`, readHeaders))
  await measure(K, 'Content API: /site', http('GET', `${content}/site`, readHeaders))
  await measure(K, 'Website read model: home page', http('GET', `${content}/website/pages/by-slug`, readHeaders))
  await measure(K, 'Website read model: an item page', async run => http('GET', `${content}/website/pages/by-slug?slug=berichten/${slugAt(run)}`, readHeaders)())
  await measure(K, 'Website read model: /layout', http('GET', `${content}/website/layout?locale=nl`, readHeaders))
  await measure(K, 'Website read model: /pages (every address)', http('GET', `${content}/website/pages`, readHeaders), { runs: 3 })
  await measure(K, 'Admin: /api/auth/me', http('GET', '/api/auth/me', adminHeaders))
  await measure(K, 'Admin: posts list', http('GET', '/api/collections/website-posts?perPage=20', adminHeaders))
  await measure(K, 'Admin: posts list with search', http('GET', '/api/collections/website-posts?perPage=20&search=werkplaats', adminHeaders))
  await measure(K, 'Admin: products list', http('GET', '/api/collections/commerce-products?perPage=20', adminHeaders))
  await measure(K, 'Admin: media list (48)', http('GET', '/api/media?perPage=48', adminHeaders))
  await measure(K, 'Admin: audit log', http('GET', '/api/audit?perPage=20', adminHeaders))
  const wrong = { 'content-type': 'application/json', 'origin': info.apiUrl, 'x-shade-proxy-secret': PROXY_SECRET }
  const signIn = (password: string) => async () => {
    // The load test talks to the instance it started itself, on 127.0.0.1 (`base` above).
    // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request
    const response = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { ...wrong, 'x-shade-client-ip': clientIp() }, body: JSON.stringify({ email: info.admin.email, password }) })
    await response.text()
    return { status: response.status }
  }
  await measure(K, 'Sign-in (team), right password', signIn(info.admin.password), { runs: 3 })
  await measure(K, 'Sign-in (team), wrong password', signIn('not-the-password'), { runs: 3 })
  const commerce = '/api/v1/account/commerce'
  await measure(K, 'Module route: commerce /product', async run => http('GET', `${commerce}/product?slug=product-${run + 1}`, {})())
  let cart = ''
  await measure(K, 'Cart: add', async () => {
    const answer = await call('POST', `${commerce}/cart/add`, {}, { cart, sku: 'P1-0', quantity: 1 })
    cart = (JSON.parse(answer.text) as { cart?: { id?: string }, id?: string }).cart?.id ?? (JSON.parse(answer.text) as { id?: string }).id ?? cart
    return { status: answer.status, bytes: answer.bytes }
  }, { runs: 3 })
  await measure(K, 'Cart: view', async () => http('GET', `${commerce}/cart/view?cart=${cart}`, {})(), { runs: 3 })
}

// ── The 1 December evaluation's items: each at this size ────────────────────────────────────────────────────────────
const drafts = [...sample.draftIds]
const nextDraft = () => {
  const id = drafts.shift()
  if (!id) throw new Error('No draft post is left to publish')
  return id
}
const TOP = 'Referrer scans'
await measure(TOP, 'Move an entry to the trash', async run => http('DELETE', `/api/collections/website-posts/${sample.draftIds[run]}`, adminHeaders)(),
  { before: async () => {}, after: async (run) => { await call('POST', `/api/trash/entries/website-posts/${sample.draftIds[run]}/restore`, adminHeaders) } })
await measure(TOP, 'Media usage check (an image used by many posts)', http('GET', `/api/media/${sample.mediaId}/usage`, adminHeaders))
const [category] = await raw(`select id from commerce_categories limit 1`)
await measure(TOP, 'What refers to this (a category)', only(() => findReferrers(db, 'commerce-categories', category!.id!)))
await measure(TOP, 'What refers to this (a post)', only(() => findReferrers(db, 'website-posts', sample.postId)))

const COUNT = 'Counting on writes'
let created = 0
await measure(COUNT, 'Create an entry under an entries limit', async () => http('POST', '/api/collections/website-posts', adminHeaders, { data: { title: `Perf ${++created}`, slug: `perf-${Date.now()}-${created}` } })())
const kvCtx = as('queue-probe')
const kvKeys = Math.round(900 * scale)
for (let n = 0; n < kvKeys; n++) await moduleKv(kvCtx).set(`seed/${n}`, { n })
let kvWrites = 0
await measure(COUNT, 'A kv write that checks room', only(() => moduleKv(kvCtx).set(`perf/${++kvWrites}`, { n: kvWrites })), { note: `${kvKeys} keys` })
const filesCtx = as('files-probe')
const fileBytes = new Uint8Array(5_000)
const fileCount = Math.round(100 * scale)
for (let n = 0; n < fileCount; n++) await moduleFiles(filesCtx).put(`seed/${n}.pdf`, fileBytes, { contentType: 'application/pdf' })
let fileWrites = 0
await measure(COUNT, 'A file upload under a quota', only(() => moduleFiles(filesCtx).put(`perf/${++fileWrites}.pdf`, fileBytes, { contentType: 'application/pdf' })), { note: `${fileCount} files` })
await measure(COUNT, 'The Usage page', http('GET', '/api/settings/usage', adminHeaders))
await measure(COUNT, 'The Usage numbers in process (getUsage)', only(() => getUsage(seedCtx)))

const PM = 'Module manager'
const websiteCtx = as('website')
await measure(PM, 'One capability check', only(() => hasCapability(websiteCtx, 'content')))
const restore = stubModuleNetwork({ resolve: async () => ['93.184.216.34'], send: async () => new Response('ok') })
await measure(PM, 'One outbound call by a plugin (stand-in network)', only(() => moduleFetch(websiteCtx, 'https://fonts.googleapis.com/css2?family=Inter').then(response => response.text())))
restore()

const PR = 'Privacy'
await measure(PR, 'Look up the personal data of one address', http('POST', '/api/privacy/find', adminHeaders, { email: 'klant-4@voorbeeld.test' }))
await measure(PR, 'Erase the personal data of one address', async run => http('POST', '/api/privacy/erase', adminHeaders, { email: `klant-${run + 1}@voorbeeld.test` })(), { runs: 3, warm: false })

const RT = 'Retention'
let preview = ''
await measure(RT, '"Check what goes" preview', async () => {
  const answer = await call('GET', '/api/retention/preview', adminHeaders)
  preview = answer.text
  return { status: answer.status, bytes: answer.bytes }
}, { runs: 3 })
let purged = ''
await measure(RT, 'One purge', async () => {
  const answer = await call('POST', '/api/retention/run', adminHeaders)
  purged = answer.text
  return { status: answer.status, bytes: answer.bytes }
}, { runs: 1, warm: false, note: `preview ${preview}; purged ${purged}` })
samples.at(-1)!.note = `preview ${preview}; purge ${purged}`

const LOCK = 'Publish lock and cache'
await measure(LOCK, 'Publish a post with addresses (alone)', async () => http('POST', `/api/collections/website-posts/${nextDraft()}/publish`, adminHeaders, {})(), { runs: 3, warm: false })
// What the publish hands to the background now: following the addresses, in process, as the publish's subscriber does.
const movable = (await raw(`select id from website_posts where status = 'published' and slug like 'bericht-%' order by slug limit 12`)).map(row => row.id!)
const moveSlug = async (id: string) => {
  await raw(`update website_posts set slug = slug || '-m' where id = '${id}'`)
  await raw(`update website_posts_versions set slug = slug || '-m' where parent_id = '${id}'`)
}
await measure(LOCK, 'Follow the addresses after one post moved (what a publish queues)', only(run => followPublicPaths(seedCtx, { collection: 'website-posts', id: movable[run]! })),
  { runs: 3, warm: false, before: async run => moveSlug(movable[run]!) })
await measure(LOCK, 'Follow every address, nothing moved (the full read)', only(() => followPublicPaths(seedCtx)), { runs: 3 })
// A publish's follow while a full follow of every address is running: the lock waits for it, or not.
const behindFull: Sample = { area: LOCK, item: 'A publish address follow started while a full follow runs', scale, runs: [] }
for (let run = 0; run < 3; run++) {
  const id = movable[8 + run]!
  await moveSlug(id)
  const from = await mark()
  const full = followPublicPaths(seedCtx)
  await new Promise(resolve => setTimeout(resolve, 20))
  const started = performance.now()
  await followPublicPaths(seedCtx, { collection: 'website-posts', id })
  behindFull.runs.push({ ms: Math.round((performance.now() - started) * 10) / 10, from, to: await mark() })
  await full
}
samples.push(behindFull)
const twoFollows: Sample = { area: LOCK, item: 'Two address follows at once (paths.moves): the slower one', scale, runs: [] }
for (let run = 0; run < 2; run++) {
  const ids = [movable[3 + run * 2]!, movable[4 + run * 2]!]
  for (const id of ids) await moveSlug(id)
  const from = await mark()
  const started = performance.now()
  const times = await Promise.all(ids.map(async (id) => {
    await followPublicPaths(seedCtx, { collection: 'website-posts', id })
    return performance.now() - started
  }))
  twoFollows.runs.push({ ms: Math.round(Math.max(...times) * 10) / 10, from, to: await mark() })
  twoFollows.note = `${twoFollows.note ?? ''}run ${run + 1}: ${times.map(time => Math.round(time)).join(' and ')} ms; `
}
samples.push(twoFollows)
const both: { first: number[], second: number[] } = { first: [], second: [] }
const pairs: Sample = { area: LOCK, item: 'Two publishes with addresses at once: the slower one', scale, runs: [] }
for (let run = 0; run < 3; run++) {
  const [a, b] = [nextDraft(), nextDraft()]
  const from = await mark()
  const started = performance.now()
  const times = await Promise.all([a, b].map(async (id) => {
    const answer = await call('POST', `/api/collections/website-posts/${id}/publish`, adminHeaders, {})
    return { ms: performance.now() - started, status: answer.status }
  }))
  const to = await mark()
  times.sort((x, y) => x.ms - y.ms)
  both.first.push(Math.round(times[0]!.ms))
  both.second.push(Math.round(times[1]!.ms))
  pairs.runs.push({ ms: Math.round(times[1]!.ms * 10) / 10, from, to, status: times[1]!.status })
}
pairs.note = `faster one ${both.first.join(', ')} ms; slower one ${both.second.join(', ')} ms`
samples.push(pairs)
console.error(`[perf] ${LOCK} / two at once: ${pairs.note}`)
// 50 simultaneous reads of one popular key just after a publish: how many statements, against one cold read.
const stampede: Sample = { area: LOCK, item: '50 simultaneous reads of one key just after a publish', scale, runs: [] }
for (let run = 0; run < 3; run++) {
  await call('POST', `/api/collections/website-posts/${nextDraft()}/publish`, adminHeaders, {})
  const from = await mark()
  const started = performance.now()
  const answers = await Promise.all(Array.from({ length: 50 }, () => call('GET', `${content}/collections/website-posts?perPage=20&page=1`, readHeaders)))
  const ms = performance.now() - started
  const to = await mark()
  stampede.runs.push({ ms: Math.round(ms * 10) / 10, from, to, status: Math.max(...answers.map(answer => answer.status)) })
}
samples.push(stampede)

const ML = 'Mailing lists'
const recipients = Array.from({ length: Math.min(200, Math.round(2000 * scale)) }, (_, n) => `lijst-${n + 1}@voorbeeld.test`)
const mailer = as('commerce')
const bulk: Sample = { per: recipients.length, area: ML, item: `A send to ${recipients.length} contacts (one message each)`, scale, runs: [] }
for (let run = 0; run < 2; run++) {
  const from = await mark()
  const started = performance.now()
  for (const to of recipients) {
    const answer = await sendBulkEmail(mailer, { list: 'nieuws-1', to, subject: 'Nieuws', text: 'Het nieuws van deze maand.', unsubscribeUrl: 'https://example.org/afmelden' })
    if (!answer.sent) throw new Error(`The bulk send to ${to} was not sent: ${answer.reason}`)
  }
  const ms = performance.now() - started
  bulk.runs.push({ ms: Math.round(ms * 10) / 10, from, to: await mark() })
}
bulk.note = `${recipients.length} messages sent per run, all to confirmed subscribers`
samples.push(bulk)
await measure(ML, 'The Lists screen (listBulkLists)', only(() => listBulkLists(seedCtx)))

const SR = 'Search'
await measure(SR, 'Content API: a common word', http('GET', `${content}/collections/website-posts?search=werkplaats&perPage=20`, readHeaders))
await measure(SR, 'Admin: a common word in the entries list', http('GET', '/api/collections/website-posts?perPage=20&search=werkplaats', adminHeaders))
await measure(SR, 'Admin: the search palette', http('GET', '/api/search/entries?q=werkplaats', adminHeaders))

const API = 'Content API'
const repeated: Sample = { area: API, item: 'A repeated read of the same list', scale, runs: [] }
let validators = ''
for (let run = 0; run < 4; run++) {
  const from = await mark()
  const started = performance.now()
  const answer = await call('GET', `${content}/collections/website-posts?perPage=20`, readHeaders)
  const ms = performance.now() - started
  if (run === 0) validators = `etag ${answer.headers.get('etag') ?? 'none'}; last-modified ${answer.headers.get('last-modified') ?? 'none'}; cache-control ${answer.headers.get('cache-control') ?? 'none'}`
  repeated.runs.push({ ms: Math.round(ms * 10) / 10, from, to: await mark(), status: answer.status, bytes: answer.bytes })
}
const conditional = await call('GET', `${content}/collections/website-posts?perPage=20`, { ...readHeaders, 'if-none-match': '*' })
repeated.note = `${validators}; with If-None-Match the answer is ${conditional.status}`
samples.push(repeated)

writeFileSync(`${OUT}/${name}.json`, JSON.stringify({ scale, name, counts: info.counts, samples, markers: sequence }, null, 2))
child.kill('SIGKILL')
publicChild.kill('SIGKILL')
await db.$client.end()
await marker.$client.end()
process.exit(0)

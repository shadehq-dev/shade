// The load, memory and start-up part of `pnpm perf` (README.md), for the full-size instance: run in the Linux container by
// `perf.mjs`, after `perf-run.ts` made the instance.
//
// - Cold start: spawn to `GET /health` 200, for each container role, three times.
// - Resident memory of each role at rest (five seconds after it is ready) and, for the roles that serve, the peak under
//   the content API's load.
// - k6 (the binary of the pinned `grafana/k6` image, copied into the cache volume by `perf.mjs`) at 20 virtual users for
//   30 seconds: the content API, a site page through the website's read model, and sign-in (60 team members).
// The statement log is off here: the log of thousands of requests would only be noise.
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { createDb } from '../../shade/exports/db.ts'
import { createApiToken, createLocalFiles, createPreviewTokens, createTeamMember, createVault, log, SYSTEM_ACTOR_ID, trace, type ServiceContext } from '../../shade/exports/core.ts'
import { resetPermissions } from '../../shade/exports/testing.ts'
import { loadDevModules } from '../../shade/exports/installed.ts'
import { registerE2eModules, type E2eModule } from '../../e2e/modules.ts'
import { FIXTURE_PLUGINS, PLUGIN_FOLDERS, instanceName, sqlOn, startApi, type InstanceInfo } from './seed.ts'

const OUT = process.env.OUT ?? '/out'
const DURATION = process.env.DURATION ?? '30s'
const VUS = process.env.VUS ?? '20'
const info = JSON.parse(readFileSync(`/cache/instance-${instanceName(1)}.json`, 'utf8')) as InstanceInfo
const PROXY_SECRET = 'perf-proxy-secret-perf-proxy-secret-0123456789'
const PORT = 4341

const admin = createDb(process.env.SHADE_TEST_DATABASE_URL!, { max: 1 })
await sqlOn(admin)(`alter database "${new URL(info.databaseUrl).pathname.slice(1)}" reset log_statement`)
await admin.$client.end()

const rssMb = (pid: number): number => {
  const line = readFileSync(`/proc/${pid}/status`, 'utf8').split('\n').find(row => row.startsWith('VmRSS:'))
  return Math.round(Number(line?.match(/\d+/)?.[0] ?? 0) / 1024 * 10) / 10
}
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const stop = async (child: { pid?: number, kill: (signal: string) => boolean, once: (event: string, handler: () => void) => unknown }) => {
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()))
  child.kill('SIGKILL')
  await exited
}

/** Runs k6 with `script`; the summary of its metrics, and the peak resident memory of `pid` while it ran. */
async function k6(script: string, env: Record<string, string>, pid: number | null): Promise<{ summary: Record<string, unknown>, peakMb: number | null }> {
  const file = `/tmp/k6-${script}.json`
  let peak = 0
  const sample = (): void => {
    peak = Math.max(peak, rssMb(pid!))
  }
  const timer = pid ? setInterval(sample, 500) : null
  await new Promise<void>((resolve, reject) => {
    const run = spawn('/cache/k6', ['run', '--quiet', '--summary-export', file, `/work/shade/scripts/load/${script}`], { env: { ...process.env, ...env, VUS, DURATION }, stdio: ['ignore', 'ignore', 'inherit'] })
    run.on('exit', code => (code === 0 || code === 99 ? resolve() : reject(new Error(`k6 ${script} exited with ${code}`))))
  })
  if (timer) clearInterval(timer)
  return { summary: JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>, peakMb: pid ? peak : null }
}

const result: Record<string, unknown> = { vus: Number(VUS), duration: DURATION }

// The seed leaves a backlog that no worker ran (queued mail, address follows): one container works it off first, so the
// readings below are those of an instance at rest. Settled = the database's transactions barely move for two 5-second looks.
{
  const { child } = await startApi(info, PORT, 'all', { SHADE_PROXY_SECRET: PROXY_SECRET })
  const watch = createDb(info.databaseUrl, { max: 1 })
  const commits = async () => Number((await sqlOn(watch)('select xact_commit from pg_stat_database where datname = current_database()'))[0]!.xact_commit)
  const drainStarted = Date.now()
  let quiet = 0
  let last = await commits()
  while (quiet < 2 && Date.now() - drainStarted < 300_000) {
    await sleep(5000)
    const now = await commits()
    quiet = now - last <= 12 ? quiet + 1 : 0
    last = now
  }
  console.error(`[perf] backlog drained after ${Math.round((Date.now() - drainStarted) / 1000)} s${quiet < 2 ? ' (gave up: still busy)' : ''}`)
  await watch.$client.end()
  await stop(child)
}

// ── Cold start and memory at rest, per role ───────────────────────────────────────────────────────────────────────────
const roles: Record<string, { readyMs: number[], restMb: number | null, loadPeakMb: number | null }> = {}
for (const role of ['all', 'admin', 'public', 'worker']) {
  const entry = { readyMs: [] as number[], restMb: null as number | null, loadPeakMb: null as number | null }
  roles[role] = entry
  for (let run = 0; run < 3; run++) {
    const { child, readyMs } = await startApi(info, PORT, role, { SHADE_PROXY_SECRET: PROXY_SECRET })
    entry.readyMs.push(readyMs)
    if (run === 2) {
      await sleep(5000)
      entry.restMb = rssMb(child.pid!)
    }
    await stop(child)
  }
  console.error(`[perf] ${role}: ready ${entry.readyMs.join(', ')} ms, at rest ${entry.restMb} MB`)
}
result.roles = roles

// A read token: the public role's content API takes read tokens only.
const readDb = createDb(info.databaseUrl, { max: 1 })
const [owner] = await sqlOn(readDb)(`select id from team_members where email = '${info.admin.email}'`)
resetPermissions()
await registerE2eModules((await loadDevModules([...PLUGIN_FOLDERS, ...FIXTURE_PLUGINS])).map(({ plugin, dir }) => ({ plugin, dir }) as unknown as E2eModule))
const readCtx: ServiceContext = { db: readDb, actor: { id: owner!.id!, role: 'admin', name: 'Perf' }, via: 'cli', files: createLocalFiles({ root: '/work/uploads', publicBaseUrl: `${info.apiUrl}/uploads` }), rebuild: { request: () => {}, flush: async () => {} }, log, trace, vault: createVault(info.appSecret, 'shade:plugin-settings'), previews: createPreviewTokens(info.appSecret) }
const readToken = (await createApiToken(readCtx, { name: 'Perf read', kind: 'read' })).raw
// Posts the content API and the read model can answer for: published ones that kept their slug (the timed address follows renamed some, and every tenth post is a draft: seed.ts).
const published = (await sqlOn(readDb)('select slug from website_posts where status = \'published\' and slug ~ \'^bericht-[0-9]+$\' order by slug')).map(row => row.slug!)
const spread = (count: number) => Array.from({ length: count }, (_, n) => published[Math.floor(n * published.length / count)]!)
await readDb.$client.end()

// ── Load ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const content = { BASE_URL: `http://127.0.0.1:${PORT}`, TOKEN: readToken, COLLECTION: 'website-posts', SLUGS: spread(50).join(',') }
const loads: Record<string, unknown> = {}
for (const role of ['all', 'public', 'admin']) {
  const { child } = await startApi(info, PORT, role, { SHADE_PROXY_SECRET: PROXY_SECRET })
  const { summary, peakMb } = await k6('content.js', content, child.pid!)
  loads[`content API on role ${role}`] = { summary, peakMb }
  roles[role]!.loadPeakMb = peakMb
  console.error(`[perf] content API on ${role}: peak ${peakMb} MB`)
  if (role === 'all') {
    const page = await k6('site-page.js', { ...content, READ_MODEL: '/api/v1/content/website/pages/by-slug', PAGES: `,${spread(5).map(slug => `berichten/${slug}`).join(',')}` }, child.pid!)
    loads['site page (website read model, home and 5 posts)'] = page
    // Sign-in: 60 team members with one password, and the proxy secret so each virtual user is its own address.
    const db = createDb(info.databaseUrl, { max: 2 })
    const ctx: ServiceContext = { db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Perf' }, via: 'cli', files: createLocalFiles({ root: '/work/uploads', publicBaseUrl: `${info.apiUrl}/uploads` }), rebuild: { request: () => {}, flush: async () => {} }, log, trace, vault: createVault(info.appSecret, 'shade:plugin-settings'), previews: createPreviewTokens(info.appSecret) }
    const password = randomBytes(12).toString('base64url')
    for (let n = 0; n < 60; n++) await createTeamMember(ctx, { email: `perf-${n}@shade.test`, name: `Perf ${n}`, role: 'editor', password })
    await db.$client.end()
    loads['sign-in (60 accounts, proxy secret)'] = await k6('sign-in.js', { BASE_URL: content.BASE_URL, PASSWORD: password, ACCOUNTS: '60', PROXY_SECRET: PROXY_SECRET, ORIGIN: info.apiUrl }, child.pid!)
  }
  await stop(child)
}
result.loads = loads
writeFileSync(`${OUT}/load.json`, JSON.stringify(result, null, 2))
process.exit(0)

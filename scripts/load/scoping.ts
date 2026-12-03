// What scoping statements would cost, run in the Linux container by `scoping.mjs` (README.md, "The cost of scoping") on
// the driver's own Postgres. Nothing of SHADE changes: the scoped statements are written here by hand, as a scoped
// handle would send them, and row-level security is switched on for every table of the instance's database.
//
//   node scripts/load/scoping.ts prepare   seeds the full-size instance (seed.ts, named `scoping`), makes `shade_app` (a
//                                          role that owns nothing) and turns row-level security on for every table
//   node scripts/load/scoping.ts counts    each request's statements and transactions (from the statement log), and the
//                                          plans of its reads as the owner and as `shade_app` under each policy shape;
//                                          writes <OUT>/counts.json
//   node scripts/load/scoping.ts policies  gives every table the policy of the shape `POLICY` names
//   node scripts/load/scoping.ts pass      one pass: the statements alone, then the API's requests, as the owner and as
//                                          `shade_app` in turn; writes <OUT>/pass-<PASS>.json
//
// The instance's own role, `shade`, is a superuser here (as on the test server) and owns every table, so row-level
// security never applies to it: it is the baseline. `shade_app` is subject to every table's policy, which reads the owner
// and the tenant from two settings. The settings are the role's defaults, so an API process connected as `shade_app`
// passes the policies without a scoped handle: its requests show the policies' cost, and the statements alone show the
// handle's. Two shapes of the same policy (`SHAPES`) are measured, as they plan differently.
import type { ChildProcess } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createDb } from '../../shade/exports/db.ts'
import { seedInstance, sqlOn, startApi, type InstanceInfo } from './seed.ts'

const mode = process.argv[2]
const OUT = process.env.OUT ?? '/out'
const NAME = 'scoping'
const APP_ROLE = 'shade_app'
/** The owners every policy here lets in: a plugin's table's (the plugin, content and the plugin manager). */
const OWNERS = ['plugin:website', 'content', 'plugins']
const PORTS = { owner: 4341, app: 4343 }
const log = (text: string) => console.error(`[scoping] ${text}`)
const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.floor(sorted.length / 2)]! : Number.NaN
}
const quantile = (values: number[], q: number): number => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]! : Number.NaN
}
const round = (value: number, digits = 3) => Math.round(value * 10 ** digits) / 10 ** digits

const server = process.env.SHADE_TEST_DATABASE_URL!
/** The instance's address as `shade_app`. */
const appUrl = (info: InstanceInfo) => {
  const url = new URL(info.databaseUrl)
  url.username = APP_ROLE
  url.password = APP_ROLE
  return url.toString()
}
const owners = `array[${OWNERS.map(owner => `'${owner}'`).join(', ')}]`
/**
 * The policy, in two shapes that allow the same rows. `split`, as the plan words it: each setting read through its own
 * `(select …)`; the planner treats the owner's comparison as a filter on every row and estimates its selectivity, which
 * can change a plan. `single`: the whole check in one `(select …)`, a boolean known before the scan.
 */
const SHAPES = {
  split: `(select current_setting('shade.owner', true)) = any (${owners}) and (select current_setting('shade.tenant', true)) = 'main'`,
  single: `(select current_setting('shade.owner', true) = any (${owners}) and current_setting('shade.tenant', true) = 'main')`
}
type Shape = keyof typeof SHAPES
/** Gives every table of the instance's database the policy of `shape`, in one transaction. */
async function setPolicies(raw: ReturnType<typeof sqlOn>, shape: Shape): Promise<number> {
  const tables = (await raw(`select tablename from pg_tables where schemaname = 'public'`)).map(row => row.tablename!)
  const statements = tables.flatMap(table => [
    `alter table "${table}" enable row level security`,
    `drop policy if exists scoped on "${table}"`,
    `create policy scoped on "${table}" to ${APP_ROLE} using (${SHAPES[shape]}) with check (${SHAPES[shape]})`
  ])
  await raw(['begin', ...statements, 'commit'].join(';\n'))
  return tables.length
}

if (mode === 'prepare') {
  const info = await seedInstance(NAME, 1)
  const root = createDb(server, { max: 1 })
  const rootSql = sqlOn(root)
  await rootSql(`drop role if exists ${APP_ROLE}`).catch(() => {})
  await rootSql(`create role ${APP_ROLE} login password '${APP_ROLE}' nosuperuser nobypassrls nocreatedb nocreaterole`)
  // The settings the policies read, as the role's defaults (a scoped handle would set them per transaction).
  await rootSql(`alter role ${APP_ROLE} set shade.owner = 'content'`)
  await rootSql(`alter role ${APP_ROLE} set shade.tenant = 'main'`)
  await root.$client.end()
  const db = createDb(info.databaseUrl, { max: 1 })
  const raw = sqlOn(db)
  await raw('create extension if not exists pg_stat_statements')
  for (const schema of ['public', 'drizzle']) {
    await raw(`grant usage on schema ${schema} to ${APP_ROLE}`)
    await raw(`grant select, insert, update, delete on all tables in schema ${schema} to ${APP_ROLE}`)
    await raw(`grant usage, select on all sequences in schema ${schema} to ${APP_ROLE}`)
  }
  const tables = await setPolicies(raw, 'split')
  // What the statements alone read: one row of each of five tables, by key.
  const one = async (query: string) => (await raw(query))[0]!
  const keys = {
    post: (await one(`select id from website_posts where slug = 'bericht-100'`)).id!,
    media: (await one(`select id from media order by filename limit 1`)).id!,
    product: (await one(`select id from commerce_products where slug = 'product-1'`)).id!,
    path: (await one(`select path from public_paths order by path limit 1`)).path!
  }
  writeFileSync('/cache/scoping-keys.json', JSON.stringify(keys))
  log(`row-level security on for ${tables} tables`)
  await raw('analyze')
  await db.$client.end()
  process.exit(0)
}

const info = JSON.parse(readFileSync(`/cache/instance-${NAME}.json`, 'utf8')) as InstanceInfo
if (mode === 'policies') {
  const shape = process.env.POLICY as Shape
  if (!(shape in SHAPES)) throw new Error(`POLICY is one of ${Object.keys(SHAPES).join(', ')}`)
  const db = createDb(info.databaseUrl, { max: 1 })
  log(`policies of the ${shape} shape on ${await setPolicies(sqlOn(db), shape)} tables`)
  await db.$client.end()
  process.exit(0)
}
const keys = JSON.parse(readFileSync('/cache/scoping-keys.json', 'utf8')) as { post: string, media: string, product: string, path: string }
const content = '/api/v1/content'
/** A published post's slug (every tenth post is a draft). */
const slugAt = (run: number) => {
  const n = 101 + (run % 60) * 7
  return `bericht-${n % 10 === 0 ? n + 1 : n}`
}
/** The requests 0019 point 14.2's budget names, as `pnpm perf` asks them (perf-run.ts). */
const ITEMS: { item: string, path: (run: number) => string }[] = [
  { item: 'Content API: one post by slug', path: run => `${content}/collections/website-posts/${slugAt(run)}` },
  { item: 'Content API: posts, 20 a page', path: () => `${content}/collections/website-posts?perPage=20` },
  { item: 'Content API: posts, 100 a page (page 40)', path: () => `${content}/collections/website-posts?perPage=100&page=40` },
  { item: 'Content API: list with search', path: () => `${content}/collections/website-posts?search=werkplaats&perPage=20` },
  { item: 'Content API: /site', path: () => `${content}/site` },
  { item: 'Website read model: home page', path: () => `${content}/website/pages/by-slug` },
  { item: 'Website read model: an item page', path: run => `${content}/website/pages/by-slug?slug=berichten/${slugAt(run)}` },
  { item: 'Website read model: /layout', path: () => `${content}/website/layout?locale=nl` }
]
const headers = { authorization: `Bearer ${info.token}` }
async function get(port: number, path: string): Promise<number> {
  const started = performance.now()
  const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers })
  await response.text()
  const ms = performance.now() - started
  if (response.status !== 200) throw new Error(`${path} answered ${response.status} on port ${port}`)
  return ms
}
/** The two API processes: the same build and database, one as the owner (the baseline), one as `shade_app`. */
async function startBoth() {
  const extra = (prefix: string) => ({ MIGRATE_ON_START: 'false', SHADE_LIMIT_ENTRIES: '1000000', REDIS_PREFIX: `scoping-${prefix}:` })
  const owner = await startApi(info, PORTS.owner, 'admin', extra('owner'))
  running.push(owner.child)
  const app = await startApi({ ...info, databaseUrl: appUrl(info) }, PORTS.app, 'admin', extra('app'))
  running.push(app.child)
  return [owner.child, app.child]
}
/** The API processes started here, stopped whatever ends the script (a failure must not leave them holding its output open). */
const running: ChildProcess[] = []
process.on('exit', () => {
  for (const child of running) child.kill('SIGKILL')
})
async function stopAll(children: ChildProcess[]) {
  for (const child of children) {
    const exited = new Promise<void>(resolve => child.once('exit', () => resolve()))
    child.kill('SIGKILL')
    await exited
  }
}

if (mode === 'counts') {
  // Each request asked ten times through the owner's process, between two marker statements, with every statement
  // logged (`log_statement = all` on this database; the driver's Postgres writes its log to a file with each line's
  // virtual transaction id, `%v`). Statements that share a transaction id are one transaction: one that starts with
  // `begin` is a transaction opened by the code, any other is a statement on its own. The API's own polling lands in the
  // window too (about one statement a second; the ten requests take well under that).
  const TIMES = 10
  const root = createDb(server, { max: 1 })
  await sqlOn(root)(`alter database "${new URL(info.databaseUrl).pathname.slice(1)}" set log_statement = 'all'`)
  await root.$client.end()
  const db = createDb(info.databaseUrl, { max: 1 })
  const raw = sqlOn(db)
  await raw(`set application_name = 'scoping'`)
  const children = await startBoth()
  const UTILITY = /^\s*(begin|commit|rollback|savepoint|release|set transaction)/i
  async function window(name: string, work: () => Promise<void>) {
    await raw('select pg_stat_statements_reset()')
    await raw(`select 'SCOPING start ${name}'`)
    await work()
    await raw(`select 'SCOPING end ${name}'`)
    const file = (await raw(`select pg_current_logfile() as file`))[0]!.file!
    const text = (await raw(`select pg_read_file('${file}') as text`))[0]!.text!
    const lines = text.slice(text.lastIndexOf(`SCOPING start ${name}`), text.lastIndexOf(`SCOPING end ${name}`)).split('\n')
    // `<time>|<user>|<application>|<virtual transaction>|<pid>|LOG:  statement: …` or `…|LOG:  execute <name>: …`.
    const byTransaction = new Map<string, string[]>()
    for (const line of lines) {
      const parts = /^[^|]*\|shade\|([^|]*)\|([^|]*)\|\d+\|LOG:\s+(?:statement|execute [^:]*): (.*)$/.exec(line)
      if (!parts || parts[1] === 'scoping') continue
      byTransaction.set(parts[2]!, [...(byTransaction.get(parts[2]!) ?? []), parts[3]!])
    }
    const groups = [...byTransaction.values()]
    const opened = groups.filter(group => /^\s*begin/i.test(group[0]!))
    const rows = (await raw(`select query, calls from pg_stat_statements where dbid = (select oid from pg_database where datname = current_database()) and query not ilike '%pg_stat%' and query not ilike '%SCOPING%'`))
    return {
      statements: groups.flat().filter(statement => !UTILITY.test(statement)).length,
      opened: opened.length,
      inOpened: opened.flat().filter(statement => !UTILITY.test(statement)).length,
      alone: groups.filter(group => !/^\s*begin/i.test(group[0]!)).length,
      rows
    }
  }
  const counts: Record<string, unknown>[] = []
  for (const { item, path } of ITEMS) {
    await get(PORTS.owner, path(0))
    const seen = await window(item, async () => {
      for (let run = 0; run < TIMES; run++) await get(PORTS.owner, path(run))
    })
    const statements = seen.statements / TIMES
    const explicit = seen.opened / TIMES
    const alone = seen.alone / TIMES
    const reads = seen.rows.filter(row => /^\s*(select|with)/i.test(row.query!) && Number(row.calls) >= TIMES && !/set_config|^\s*select \$1\s*$/i.test(row.query!)).map(row => row.query!)
    counts.push({ item, statements: round(statements, 1), explicit: round(explicit, 1), inExplicit: round(seen.inOpened / TIMES, 1), autocommit: round(alone, 1), reads })
    log(`${item}: ${round(statements, 1)} statements, ${round(explicit, 1)} transactions opened (${round(seen.inOpened / TIMES, 1)} statements in them), ${round(alone, 1)} statements on their own`)
  }
  await stopAll(children)
  // The plan of each read the requests sent (a generic plan: pg_stat_statements keeps no values), as the owner and as
  // `shade_app` under each shape of the policy.
  const explain = async (url: string, query: string) => {
    const client = createDb(url, { max: 1 })
    try {
      return (await sqlOn(client)(`explain (generic_plan, costs off) ${query}`)).map(line => line['QUERY PLAN']).join('\n')
    } catch (error) {
      return `(no plan: ${(error as Error).message})`
    } finally {
      await client.$client.end()
    }
  }
  const plans = new Map<string, Record<string, string>>()
  for (const query of new Set(counts.flatMap(entry => entry.reads as string[]))) plans.set(query, { owner: await explain(info.databaseUrl, query) })
  for (const shape of Object.keys(SHAPES) as Shape[]) {
    await setPolicies(raw, shape)
    for (const [query, plan] of plans) plan[shape] = await explain(appUrl(info), query)
  }
  await setPolicies(raw, 'split')
  writeFileSync(`${OUT}/counts.json`, JSON.stringify({ counts: counts.map(entry => ({ ...entry, plans: (entry.reads as string[]).map(query => ({ query, ...plans.get(query) })) })) }, null, 1))
  await db.$client.end()
  const reset = createDb(server, { max: 1 })
  await sqlOn(reset)(`alter database "${new URL(info.databaseUrl).pathname.slice(1)}" reset log_statement`)
  await reset.$client.end()
  process.exit(0)
}

if (mode !== 'pass') {
  console.error('Usage: node scripts/load/scoping.ts prepare|counts|policies|pass')
  process.exit(2)
}

// ── One pass ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const PASS = process.env.PASS ?? '1'
const BLOCKS = Number(process.env.BLOCKS ?? 6)
const PER_BLOCK = Number(process.env.PER_BLOCK ?? 300)
const PAIRS = Number(process.env.PAIRS ?? 60)

// 1. The statements alone, on one connection each, in round-robin blocks so every case meets the same noise.
const baselineDb = createDb(info.databaseUrl, { max: 1 })
const appDb = createDb(appUrl(info), { max: 1 })
const owner = baselineDb.$client
const app = appDb.$client
const ownerReserved = await createDb(info.databaseUrl, { max: 1 }).$client.reserve()
const appReserved = await createDb(appUrl(info), { max: 1 }).$client.reserve()
/** What the cases need of a pool, a transaction or a reserved connection: a tagged template that sends a statement. */
type Sql = (template: TemplateStringsArray, ...values: string[]) => Promise<unknown>
const read = (sql: Sql) => sql`select id, title, slug, status, updated_at from website_posts where id = ${keys.post}`
const settings = (sql: Sql, who = 'content') => sql`select set_config('shade.owner', ${who}, true), set_config('shade.tenant', 'main', true)`
const switchTo = (sql: Sql, who: string) => sql`select set_config('shade.owner', ${who}, true)`
const five = [
  (sql: Sql) => read(sql),
  (sql: Sql) => sql`select title, slug from website_posts_locales where parent_id = ${keys.post} and locale = 'en'`,
  (sql: Sql) => sql`select id, filename, width, height from media where id = ${keys.media}`,
  (sql: Sql) => sql`select path, collection, slug from public_paths where path = ${keys.path}`,
  (sql: Sql) => sql`select id, title, slug from commerce_products where id = ${keys.product}`
]
const CASES: Record<string, () => Promise<unknown>> = {
  'round trip (select 1)': () => owner`select 1`,
  'one row by key': () => read(owner),
  'one row by key, policy on': () => read(app),
  'one row by key, scoped through begin': () => owner.begin(sql => [settings(sql), read(sql)]),
  'one row by key, scoped through begin, policy on': () => app.begin(sql => [settings(sql), read(sql)]),
  'one row by key, scoped and pipelined': () => Promise.all([ownerReserved`begin`, settings(ownerReserved), read(ownerReserved), ownerReserved`commit`]),
  'one row by key, scoped and pipelined, policy on': () => Promise.all([appReserved`begin`, settings(appReserved), read(appReserved), appReserved`commit`]),
  'five statements in a transaction': () => owner.begin(async (sql) => {
    for (const statement of five) await statement(sql)
  }),
  'five statements, scoped, owner changed twice (pipelined), policy on': () => app.begin(async (sql) => {
    await Promise.all([settings(sql), five[0]!(sql)])
    await five[1]!(sql)
    await Promise.all([switchTo(sql, 'plugins'), five[2]!(sql)])
    await five[3]!(sql)
    await Promise.all([switchTo(sql, 'content'), five[4]!(sql)])
  }),
  'five statements, scoped, owner changed twice (each awaited), policy on': () => app.begin(async (sql) => {
    await settings(sql)
    await five[0]!(sql)
    await five[1]!(sql)
    await switchTo(sql, 'plugins')
    await five[2]!(sql)
    await five[3]!(sql)
    await switchTo(sql, 'content')
    await five[4]!(sql)
  })
}
// Each case's answer checked once: the policies must let the scoped reads through, or the timings measure nothing.
for (const [name, run] of Object.entries(CASES)) {
  const answer = await run()
  const rows = Array.isArray(answer) ? answer.flat(2) : answer
  if (name.includes('row by key') && !(Array.isArray(rows) && rows.some(row => row && (row as { id?: string }).id === keys.post))) throw new Error(`${name}: the row was not read`)
}
const micro: Record<string, number[]> = Object.fromEntries(Object.keys(CASES).map(name => [name, []]))
const blockMedians: Record<string, number[]> = Object.fromEntries(Object.keys(CASES).map(name => [name, []]))
for (let block = 0; block < BLOCKS; block++) {
  for (const [name, run] of Object.entries(CASES)) {
    for (let n = 0; n < 50; n++) await run()
    const times: number[] = []
    for (let n = 0; n < PER_BLOCK; n++) {
      const started = performance.now()
      await run()
      times.push((performance.now() - started) * 1000)
    }
    micro[name]!.push(...times)
    blockMedians[name]!.push(median(times))
  }
}
const statements = Object.fromEntries(Object.entries(micro).map(([name, times]) => [name, { medianUs: round(median(times), 1), p90Us: round(quantile(times, 0.9), 1), blockMediansUs: blockMedians[name]!.map(value => round(value, 1)) }]))
for (const [name, value] of Object.entries(statements)) log(`${name}: ${value.medianUs} us (p90 ${value.p90Us})`)
ownerReserved.release()
appReserved.release()

// 2. The API's requests, as the owner and as `shade_app` in turn (the order swapped each time), so drift lands on both.
const children = await startBoth()
const requests: Record<string, { ownerMs: number[], appMs: number[] }> = {}
for (const { item, path } of ITEMS) {
  for (let run = 0; run < 3; run++) {
    await get(PORTS.owner, path(run))
    await get(PORTS.app, path(run))
  }
  const ownerMs: number[] = []
  const appMs: number[] = []
  for (let run = 0; run < PAIRS; run++) {
    if (run % 2 === 0) {
      ownerMs.push(await get(PORTS.owner, path(run)))
      appMs.push(await get(PORTS.app, path(run)))
    } else {
      appMs.push(await get(PORTS.app, path(run)))
      ownerMs.push(await get(PORTS.owner, path(run)))
    }
  }
  requests[item] = { ownerMs: ownerMs.map(value => round(value, 2)), appMs: appMs.map(value => round(value, 2)) }
  log(`${item}: owner ${round(median(ownerMs), 2)} ms, policies on ${round(median(appMs), 2)} ms`)
}
await stopAll(children)
writeFileSync(`${OUT}/pass-${PASS}.json`, JSON.stringify({ statements, requests }, null, 1))
await baselineDb.$client.end()
await appDb.$client.end()
process.exit(0)

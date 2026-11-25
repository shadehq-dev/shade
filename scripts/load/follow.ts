// Following addresses after a publish, and what emitting its events costs (read and publish speed RP3 and RP4). Run it
// from a Linux container on the test network (`node scripts/load/linux.mjs scripts/load/follow.ts`), not from a Windows
// or macOS host, whose Docker port forward adds about 40 ms to every statement over 16 KB (README.md). Prints JSON.
//
// The entry-probe fixture's posts (core's suite has no website plugin): POSTS published posts (5,300 by default) at
// `/posts/<slug>` in the default language, inserted in bulk. Three measurements, RUNS times each (median and range):
// - one post's publish: its address moves; followed as the publish's subscriber follows it (only what it moved);
// - every post's address moves at once, as a template's new item path moves its items: POSTS moves, POSTS / 100 events;
// - emitting N `paths.addresses.moved` events of 100 moves in one transaction, for N = 1, 53 and 500: one at a time
//   (`emitEvent`) and together (`emitEvents`, where this checkout has it), with one durable subscriber.
import { SYSTEM_ACTOR_ID } from '../../shade/features/audit/server/audit.ts'
import * as events from '../../shade/features/events/server/index.ts'
import { followPublicPaths } from '../../shade/features/paths/server/moves.ts'
import * as tables from '../../shade/exports/tables-all.ts'
import { inTransaction, withDb, type ServiceContext } from '../../shade/kernel/context.ts'
import { createTestDatabase } from '../../shade/kernel/db/testing.ts'
import { log } from '../../shade/kernel/log.ts'
import { trace } from '../../shade/kernel/trace.ts'
import { loadEntryProbe, POSTS, resetEntryProbe } from '../../shade/test/testing/fixtures/plugins/entry-probe/testing.ts'

const COUNT = Number(process.env.POSTS ?? 5300)
const RUNS = Number(process.env.RUNS ?? 5)

const test = await createTestDatabase()
const ctx: ServiceContext = {
  db: test.db,
  log,
  trace,
  actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'load' },
  via: 'cli',
  get files(): never {
    throw new Error('unused')
  },
  rebuild: { request: () => {}, flush: async () => {} }
}

/** Runs `work` `RUNS` times after `before`, counting its statements: the median and range of the times, and the statements. */
async function measure(before: () => Promise<unknown>, work: () => Promise<unknown>): Promise<{ medianMs: number, minMs: number, maxMs: number, statements: number }> {
  const client = test.db.$client as unknown as { options: { debug?: (connection: number, query: string) => void } }
  const times: number[] = []
  let statements = 0
  for (let run = 0; run < RUNS; run++) {
    await before()
    let count = 0
    client.options.debug = () => void count++
    const started = performance.now()
    try {
      await work()
    } finally {
      client.options.debug = undefined
    }
    times.push(performance.now() - started)
    statements = count
  }
  times.sort((a, b) => a - b)
  const round = (ms: number) => Math.round(ms * 10) / 10
  return { medianMs: round(times[Math.floor(times.length / 2)]!), minMs: round(times[0]!), maxMs: round(times.at(-1)!), statements }
}

/** Raw SQL on the test database's client (no drizzle import: the container installs SHADE's core only, under shade/). */
const raw = (text: string) => (test.db.$client as unknown as { unsafe: (query: string) => Promise<Record<string, string>[]> }).unsafe(text)

try {
  await loadEntryProbe(test.db)
  await test.db.insert(tables.settings).values({ id: 1, values: { siteName: 'Load', siteUrl: 'https://example.org', languages: { default: 'nl', others: [] }, defaultSeo: { titleTemplate: '%s' } } as never })
  // Posts in bulk: published, one version each (a published post has its published version).
  await raw(`insert into entry_probe_posts (title, slug, status) select 'Bericht ' || n, 'bericht-' || n, 'draft' from generate_series(1, ${COUNT}) n`)
  await raw(`insert into entry_probe_posts_versions (parent_id, title, slug) select id, title, slug from entry_probe_posts`)
  await raw(`update entry_probe_posts p set latest_version_id = v.id, published_version_id = v.id, status = 'published', published_at = now() from entry_probe_posts_versions v where v.parent_id = p.id`)
  await raw('analyze')
  await followPublicPaths(ctx)
  const [one] = await raw(`select id from entry_probe_posts where slug = 'bericht-1'`)

  let step = 0
  const onePost = await measure(
    () => raw(`update entry_probe_posts set slug = 'bericht-1-${++step}' where id = '${one!.id}'`),
    () => followPublicPaths(ctx, { collection: POSTS, id: one!.id })
  )
  const everyPost = await measure(
    () => raw(`update entry_probe_posts set slug = 'r${++step}-' || slug`),
    () => followPublicPaths(ctx)
  )

  // The emit cost per event, with one durable subscriber (the website plugin's in a real instance).
  events.subscribe('paths.addresses.moved', 'load-probe', async () => {})
  const moves = Array.from({ length: 100 }, (_, index) => ({ collection: POSTS, id: globalThis.crypto.randomUUID(), locale: 'nl', title: `Bericht ${index}`, from: `/posts/bericht-${index}`, to: `/posts/nieuw-bericht-${index}` }))
  const subject = { type: 'paths', id: 'addresses' }
  const emits: Record<string, unknown> = {}
  for (const count of [1, 53, 500]) {
    const list = Array.from({ length: count }, () => ({ name: 'paths.addresses.moved', subject, data: { moves } }))
    const clear = () => raw('delete from events; delete from queue_outbox')
    const oneByOne = await measure(clear, () => inTransaction(ctx, async ({ db }) => {
      for (const item of list) await events.emitEvent(withDb(ctx, db), item.name, item.subject, item.data)
    }))
    const together = 'emitEvents' in events
      ? await measure(clear, () => inTransaction(ctx, ({ db }) => (events as { emitEvents: (ctx: ServiceContext, list: unknown[]) => Promise<unknown> }).emitEvents(withDb(ctx, db), list)))
      : null
    const per = (result: { medianMs: number } | null) => (result ? Math.round(result.medianMs / count * 100) / 100 : null)
    emits[count] = { oneByOne, together, perEventMs: { oneByOne: per(oneByOne), together: per(together) } }
  }
  events.unsubscribe('paths.addresses.moved', 'load-probe')

  console.log(JSON.stringify({ posts: COUNT, runs: RUNS, onePost, everyPost: { moves: COUNT, events: Math.ceil(COUNT / 100), ...everyPost }, emits }, null, 2))
} finally {
  resetEntryProbe()
  await test.drop()
}

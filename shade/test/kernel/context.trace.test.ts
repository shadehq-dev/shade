import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { afterCommit, asPlugin, forPlugin, inTransaction, systemContext, type ServiceContext } from '../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../kernel/db/testing.ts'
import { createHookRunner } from '../../kernel/hooks.ts'
import { trace } from '../../kernel/trace.ts'
import { log } from '../../kernel/log.ts'
import { recordSpans } from '../testing/trace.ts'
import * as tables from '../../exports/tables.ts'

/*
 * Spans on the context (decision 0019 point 11.3): a transaction is a span, and so is every query a plugin's `ctx.db` runs, with
 * the plugin's name and the kind of statement, never the SQL's text or values. With no exporter the plugin gets the plain
 * handle.
 */

describe.skipIf(!TEST_DATABASE_URL)('spans on a context', () => {
  let test: TestDatabase
  let recording: ReturnType<typeof recordSpans> | undefined
  beforeEach(async () => {
    test = await createTestDatabase()
    await test.db.execute(sql`create table notes (text text not null)`)
  })
  afterEach(async () => {
    recording?.restore()
    recording = undefined
    await test.drop()
  })

  const base = (): ServiceContext => ({ db: test.db, actor: null, via: 'test', hooks: { run: async () => {} }, log, trace } as unknown as ServiceContext)

  it('makes a transaction a span, with the plugin when it is one\'s', async () => {
    recording = recordSpans()
    await inTransaction(base(), async () => {})
    await inTransaction(asPlugin(base(), 'shop'), async () => {})
    expect(recording.spans.map(span => [span.name, span.attributes.plugin])).toEqual([['db.transaction', undefined], ['db.transaction', 'shop']])
  })

  it('makes each query of a plugin\'s ctx.db a span with the plugin and the statement\'s kind, nothing of its text', async () => {
    recording = recordSpans()
    const ctx = asPlugin(base(), 'shop')
    await ctx.db.execute(sql`insert into notes (text) values (${'eva@example.org asked for a refund'})`)
    await ctx.db.execute(sql`select text from notes where text = ${'eva@example.org asked for a refund'}`)
    await ctx.db.select({ text: tables.auditLog.summary }).from(tables.auditLog).where(eq(tables.auditLog.action, 'x'))
    const queries = recording.spans.filter(span => span.name.startsWith('ctx.db'))
    expect(queries.map(span => [span.name, span.attributes.plugin])).toEqual([['ctx.db insert', 'shop'], ['ctx.db select', 'shop'], ['ctx.db select', 'shop']])
    expect(JSON.stringify(recording.spans)).not.toMatch(/eva@example|refund|notes|audit_log/)
    // Core's own context is not a plugin's: no query spans.
    recording.spans.length = 0
    await base().db.execute(sql`select 1`)
    expect(recording.spans).toEqual([])
  })

  it('keeps tracing inside a transaction, nests the queries in it, and still runs afterCommit steps', async () => {
    recording = recordSpans()
    const ran: string[] = []
    await inTransaction(asPlugin(base(), 'shop'), async (tx) => {
      await tx.db.execute(sql`insert into notes (text) values ('a')`)
      await afterCommit(tx, () => void ran.push('after'))
      expect(ran).toEqual([])
    })
    expect(ran).toEqual(['after'])
    const [transaction, query] = recording.spans
    expect(transaction!.name).toBe('db.transaction')
    expect(query).toMatchObject({ name: 'ctx.db insert', parentSpanId: transaction!.spanId })
    // A rolled-back transaction still ends its spans, as failed.
    await expect(inTransaction(asPlugin(base(), 'shop'), async () => {
      throw new Error('rolled back')
    })).rejects.toThrow('rolled back')
    expect(recording.spans.at(-1)).toMatchObject({ name: 'db.transaction', failed: true })
  })

  it('wraps a handle once however many times the context is made for the plugin, and again for another plugin', async () => {
    recording = recordSpans()
    const ctx = forPlugin(asPlugin(base(), 'shop'), 'shop')
    await ctx.db.execute(sql`select 1`)
    expect(recording.spans).toHaveLength(1)
    const other = forPlugin(ctx, 'blog')
    await other.db.execute(sql`select 1`)
    expect(recording.spans.map(span => span.attributes.plugin)).toEqual(['shop', 'blog'])
  })

  it('gives the plugin the plain handle while no exporter is set', async () => {
    const ctx = asPlugin(base(), 'shop')
    expect(ctx.db).toBe(test.db)
    expect(await systemContext(ctx, 'x').trace('noop', async () => 'ran')).toBe('ran')
  })

  it('runs a plugin\'s hook in a span with the hook and the plugin, and ctx.trace inside it as its child', async () => {
    recording = recordSpans()
    const runner = createHookRunner([{ name: 'shop', hooks: { onTest: async (ctx: ServiceContext) => void await ctx.trace('work', async () => {}, { rows: 2 }) } as never }], () => {})
    await runner.run(base(), 'onTest' as never, {} as never)
    const [hook, work] = recording.spans
    expect(hook).toMatchObject({ name: 'hook onTest', attributes: { hook: 'onTest', plugin: 'shop' } })
    expect(work).toMatchObject({ name: 'work', attributes: { rows: 2, plugin: 'shop' }, parentSpanId: hook!.spanId })
  })
})

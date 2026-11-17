import { sql } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import type { DataMigration } from '../../../features/data-migrations/server/index.ts'

/*
 * An example background data migration (decision 0002 point 6.1) for core's tests only, never an instance's: the backfill
 * after an expanding migration. A release added the column `filled` to `task_probe_rows`; the task fills it from `id`,
 * `size` rows per batch in id order, its cursor the last id it did.
 */

/** The table the example fills, with `rows` rows whose `filled` is empty. */
export async function createProbeRows(db: DbOrTx, rows: number): Promise<void> {
  await db.execute(sql`drop table if exists task_probe_rows`)
  await db.execute(sql`create table task_probe_rows (id integer primary key, filled text)`)
  await db.execute(sql`insert into task_probe_rows (id) select generate_series(1, ${rows})`)
}

/** How many rows are filled, and whether any was filled twice (`filled` counts its writes). */
export async function probeRowsFilled(db: DbOrTx): Promise<{ filled: number, twice: number }> {
  const result = await db.execute<{ filled: number, twice: number }>(sql`select count(filled)::int as filled, count(*) filter (where filled like '%,%')::int as twice from task_probe_rows`)
  return result[0]!
}

/** What a batch may do besides its work: throw after writing, or wait for the test. */
export interface ProbeHooks {
  /** Runs after the batch wrote its rows and before it answers. */
  afterWrite?: (ctx: ServiceContext, cursor: number) => Promise<void> | void
}

/** The example task: fills `size` rows a batch, from where the last batch ended. */
export function fillTask(size: number, hooks: ProbeHooks = {}, version = 1): DataMigration {
  return {
    version,
    pauseMs: 0,
    run: async (ctx, { cursor }) => {
      const after = typeof cursor === 'number' ? cursor : 0
      const done = await ctx.db.execute<{ id: number }>(sql`
        update task_probe_rows set filled = coalesce(filled || ',', '') || id::text
        where id in (select id from task_probe_rows where id > ${after} order by id limit ${size})
        returning id`)
      const ids = done.map(row => row.id)
      const last = ids.length ? Math.max(...ids) : after
      await hooks.afterWrite?.(ctx, last)
      const [total] = await ctx.db.execute<{ count: number }>(sql`select count(*)::int as count from task_probe_rows`)
      return { cursor: last, done: ids.length < size, processed: ids.length, total: total!.count }
    }
  }
}

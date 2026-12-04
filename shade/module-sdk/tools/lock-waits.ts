// Two writes at once, in a set order (concurrency pass, 13 November 2026): a transaction of the test's own holds a
// lock that stops a service halfway, so another write can land in between, as it could on a busy site. Only tests
// import it. The modules that test two writes at once (`@shadestack/module-sdk/testing`) use it instead of a copy each.
import { sql, type SQL } from 'drizzle-orm'
import type { TestDatabase } from '../../kernel/db/testing.ts'

/**
 * Runs `statement` (a `lock table …`) in a transaction of its own and keeps it open: what needs that lock waits
 * until `release()`, which ends the transaction.
 */
export async function holdLock(db: TestDatabase['db'], statement: SQL): Promise<() => Promise<void>> {
  let held!: () => void
  let open!: () => void
  const taken = new Promise<void>((resolve) => {
    held = resolve
  })
  const released = new Promise<void>((resolve) => {
    open = resolve
  })
  const holding = db.transaction(async (tx) => {
    await tx.execute(statement)
    held()
    await released
  })
  await Promise.race([taken, holding])
  return async () => {
    open()
    await holding
  }
}

/** How many sessions of this test's database wait for a lock now. */
async function waiting(db: TestDatabase['db']): Promise<number> {
  const rows = await db.execute<{ count: number }>(sql`select count(*)::int as count from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)
  return Number([...rows][0]?.count ?? 0)
}

/**
 * Resolves once `sessions` sessions of the test's database wait for a lock, or once one of `running` settles (it went
 * through without waiting): what decides when the other write starts or the held lock is let go. Fails after 10 s.
 */
export async function untilWaiting(db: TestDatabase['db'], sessions: number, ...running: Promise<unknown>[]): Promise<void> {
  let settled = false
  for (const one of running) void one.then(() => (settled = true), () => (settled = true))
  const until = Date.now() + 10_000
  while (!settled && await waiting(db) < sessions) {
    if (Date.now() > until) throw new Error(`No ${sessions} session(s) waited for a lock within 10 s`)
    await new Promise(resolve => setTimeout(resolve, 25))
  }
}

/** What a promise came to: 'ok', or its error's code. */
export const outcomeOf = (running: Promise<unknown>): Promise<string> => running.then(() => 'ok', (error: { code?: string }) => error.code ?? String(error))

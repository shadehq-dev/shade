import { sql } from 'drizzle-orm'
import type { PgTransactionConfig } from 'drizzle-orm/pg-core'
import type { ServiceContext } from '../../kernel/context.ts'
import { unscopedTransaction } from '../../kernel/data/scoped.ts'
import type { Database } from '../../kernel/db/index.ts'
import type { DbOrTx } from '../../kernel/db/client.ts'

/*
 * Two writes at once, on the real test database (the concurrency pass of 13 November 2026): one service call is held
 * at a chosen query, inside its transaction, while another runs; the test then lets it go on.
 */

type Verb = 'insert' | 'update' | 'delete'

/** A query that runs `before` first, then itself; the builder's other methods give held queries too. */
function held<T extends object>(query: T, before: () => Promise<unknown>): T {
  return new Proxy(query, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target)
      if (typeof value !== 'function') return value
      if (property === 'then') {
        return (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
          before().then(() => (value as PromiseLike<unknown>['then']).call(target, resolve, reject), reject)
      }
      return (...args: unknown[]) => {
        const result: unknown = (value as (...args: unknown[]) => unknown).apply(target, args)
        return result && typeof result === 'object' && !(result instanceof Promise) ? held(result, before) : result
      }
    }
  })
}

/**
 * `db` (a database or a transaction), and every transaction it starts, with the first `verb` query on `table` running
 * `before` first: what another request did at that moment, or a wait for the test to let it go on. A module's own
 * handle (`db(ctx)`) opens its savepoints itself: a query inside one is not held, so hold one outside it.
 */
export function beforeQuery<T extends object>(db: T, verb: Verb, table: object, before: () => Promise<unknown>): T {
  let done = false
  const wrap = <H extends object>(handle: H): H => {
    const original = handle as unknown as Record<string, (...args: unknown[]) => unknown>
    return Object.create(handle, {
      [verb]: {
        // On the receiver, not `handle`: a module's handle made over this one (`db(ctx)`) runs it with its own scope.
        value: function (this: object, target: object, ...rest: unknown[]) {
          const query = original[verb]!.call(this, target, ...rest) as object
          if (done || target !== table) return query
          done = true
          return held(query, before)
        }
      },
      transaction: {
        // Opened as `inTransaction` opens one (`unscopedTransaction`), so the held service sends what it would.
        value: (run: (tx: object) => Promise<unknown>, config?: PgTransactionConfig) => unscopedTransaction(handle as unknown as DbOrTx, tx => run(wrap(tx)), config)
      }
    }) as H
  }
  return wrap(db)
}

/** `ctx` whose first `verb` query on `table` runs `before` first (`beforeQuery`). */
export function contextBeforeQuery(ctx: ServiceContext, verb: Verb, table: object, before: () => Promise<unknown>): ServiceContext {
  return Object.create(ctx, { db: { value: beforeQuery(ctx.db, verb, table, before) } }) as ServiceContext
}

/** A point a service call is held at: `reached` once it got there, `release()` to let it go on. */
export interface Hold {
  reached: Promise<void>
  release: () => void
  /** What the held call runs at that point (for `beforeQuery`). */
  wait: () => Promise<void>
}

export function hold(): Hold {
  let reach!: () => void
  let release!: () => void
  const reached = new Promise<void>((resolve) => {
    reach = resolve
  })
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  return { reached, release, wait: () => (reach(), released) }
}

/**
 * Resolves once a statement on `db`'s database waits for a lock, or once `running` settled without waiting: a write
 * that should wait for the held one has reached its lock (or, without the lock, simply went through).
 */
export async function waitingOrSettled(db: Database, running: Promise<unknown>): Promise<void> {
  let settled = false
  running.then(() => (settled = true), () => (settled = true))
  for (let tries = 0; !settled; tries++) {
    const [row] = await db.execute<{ count: string }>(sql`select count(*)::text as count from pg_locks
      join pg_stat_activity on pg_stat_activity.pid = pg_locks.pid where not granted and datname = current_database()`)
    if (Number(row!.count) >= 1) return
    if (tries > 200) throw new Error('The second write neither waited nor finished')
    await new Promise(resolve => setTimeout(resolve, 25))
  }
}

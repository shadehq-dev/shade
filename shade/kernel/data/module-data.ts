import type { DbOrTx } from '../db/client.ts'
import { KERNEL_OWNER, MAIN_TENANT, scopedDb } from './scoped.ts'

/**
 * What a module's function takes to reach the database (decision 0019 point 8.1): the caller's context, or `withDb(ctx,
 * tx)` inside a transaction. The function runs its statements through its own module's `db(ctx)`, on the same
 * transaction, never through the caller's handle.
 */
export interface DataContext {
  readonly db: DbOrTx
}

/** A module's way to its own rows: the handle of a context, scoped to the module (decision 0019 point 8.1). */
export interface ModuleData {
  /** `ctx.db` (the database or the transaction the context is on) with its statements run as the module. */
  db: <D extends DbOrTx>(ctx: { db: D }) => D
  /**
   * A callback the module registers for another part to call with that part's handle (`registerX(own(async (db, …) =>
   * …))`): the handle it is given is scoped to the module first, so the callback runs as its own module, never as its
   * caller.
   */
  own: <A extends unknown[], R>(callback: (db: DbOrTx, ...rest: A) => R) => (db: DbOrTx, ...rest: A) => R
}

/**
 * The accessor of module `name` (`server/data.ts`): `db(ctx)` is the context's handle, on the same transaction,
 * scoped to the module in the one tenant.
 */
export function moduleData(name: string): ModuleData {
  const scope = { owner: name, tenant: MAIN_TENANT }
  return {
    db: ctx => scopedDb(ctx.db, scope),
    own: callback => (db, ...rest) => callback(scopedDb(db, scope), ...rest)
  }
}

/** The kernel's own way to its rows, for the callbacks it registers with modules: they run as the kernel. */
export const kernelData = moduleData(KERNEL_OWNER)

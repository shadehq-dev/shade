import type { DbOrTx } from '../db/client.ts'
import { MAIN_TENANT, scopedDb } from './scoped.ts'

/** A module's way to its own rows: the handle of a context, scoped to the module (decision 0019 point 8.1). */
export interface ModuleData {
  /** `ctx.db` (the database or the transaction the context is on) with its statements run as the module. */
  db: <D extends DbOrTx>(ctx: { db: D }) => D
}

/**
 * The accessor of module `name` (`server/data.ts`): `db(ctx)` is the context's handle, on the same transaction,
 * scoped to the module in the one tenant.
 */
export function moduleData(name: string): ModuleData {
  return { db: ctx => scopedDb(ctx.db, { owner: name, tenant: MAIN_TENANT }) }
}

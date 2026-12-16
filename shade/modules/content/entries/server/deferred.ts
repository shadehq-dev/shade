import type { ServiceContext } from '../../../../kernel/context.ts'
import type { Database, DbOrTx } from '../../../../kernel/db/index.ts'

/**
 * A context for publish services run inside the caller's transaction (`tx`): theirs become savepoints, so they commit
 * or roll back with the caller's own writes, and the rebuilds they ask for wait for `flush()`, which the caller runs
 * once the transaction committed. `publishMany` publishes its items this way (`publish-many.ts`), and an approved
 * review its version (state machines audit, S1). Their events are written in the same transaction (decision 0014), so they need no holding back.
 */
export function deferredContext(ctx: ServiceContext, tx: DbOrTx): { inner: ServiceContext, flush: () => Promise<void> } {
  const rebuilds: [string, string | null | undefined][] = []
  // Without spreading: the context's lazy parts stay lazy.
  const inner = Object.create(ctx, {
    // Kept: the context's `db` is typed as the database, and a transaction stands in for it here (review note).
    db: { value: tx as unknown as Database },
    rebuild: { value: { request: (reason: string, actorId?: string | null) => void rebuilds.push([reason, actorId]), flush: async () => {} } }
  }) as ServiceContext
  const flush = async () => {
    for (const [reason, actorId] of rebuilds) ctx.rebuild.request(reason, actorId)
  }
  return { inner, flush }
}

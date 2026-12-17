import type { ServiceContext } from '../../../../kernel/context.ts'
import type { Database, DbOrTx } from '../../../../kernel/db/index.ts'
import { rebuildPort, registerServicePortsFor } from '../../../../kernel/service-ports.ts'

/**
 * A context for publish services run inside the caller's transaction (`tx`): theirs become savepoints, so they commit
 * or roll back with the caller's own writes, and the rebuilds they ask for wait for `flush()`, which the caller runs
 * once the transaction committed. `publishMany` publishes its items this way (`publish-many.ts`), and an approved
 * review its version (state machines audit, S1). Their events are written in the same transaction (decision 0014), so they need no holding back.
 *
 * RS10f: the rebuild port is not a field of the context any more, so the collection is a rebuild port registered for
 * the inner context (`registerServicePortsFor`): the services inside read it from there, and `flush` hands what they
 * asked for to the caller's port once the transaction committed.
 */
export function deferredContext(ctx: ServiceContext, tx: DbOrTx): { inner: ServiceContext, flush: () => Promise<void> } {
  const rebuilds: [string, string | null | undefined][] = []
  // Without spreading: the context's lazy parts stay lazy.
  const inner = Object.create(ctx, {
    // Kept: the context's `db` is typed as the database, and a transaction stands in for it here (review note).
    db: { value: tx as unknown as Database }
  }) as ServiceContext
  registerServicePortsFor(inner, {
    rebuild: { request: (reason: string, actorId?: string | null) => void rebuilds.push([reason, actorId]), flush: async () => {} }
  })
  const flush = async () => {
    const trigger = rebuildPort(ctx)
    if (!trigger) return
    for (const [reason, actorId] of rebuilds) trigger.request(reason, actorId)
  }
  return { inner, flush }
}

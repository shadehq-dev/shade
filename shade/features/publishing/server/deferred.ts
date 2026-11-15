import type { ServiceContext } from '../../../kernel/context.ts'
import type { Database, DbOrTx } from '../../../kernel/db/index.ts'
import type { HookRunner } from '../../../kernel/hooks.ts'

/**
 * A context for publish services run inside the caller's transaction (`tx`): theirs become savepoints, so they commit
 * or roll back with the caller's own writes, and the rebuilds and hooks they ask for wait for `flush()`, which the
 * caller runs once the transaction committed. A release publishes its items this way, and an approved review its
 * version (state machines audit, S1).
 */
export function deferredContext(ctx: ServiceContext, tx: DbOrTx): { inner: ServiceContext, flush: () => Promise<void> } {
  const rebuilds: [string, string | null | undefined][] = []
  const hooks: Parameters<HookRunner['run']>[] = []
  // Without spreading: the context's lazy parts stay lazy.
  const inner = Object.create(ctx, {
    // Kept: the context's `db` is typed as the database, and a transaction stands in for it here (review note).
    db: { value: tx as unknown as Database },
    rebuild: { value: { request: (reason: string, actorId?: string | null) => void rebuilds.push([reason, actorId]), flush: async () => {} } },
    hooks: { value: { run: async (...args: Parameters<HookRunner['run']>) => void hooks.push(args) } }
  }) as ServiceContext
  const flush = async () => {
    for (const [reason, actorId] of rebuilds) ctx.rebuild.request(reason, actorId)
    for (const [, name, payload] of hooks) await ctx.hooks.run(ctx, name, payload as never)
  }
  return { inner, flush }
}

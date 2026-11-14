import type { ServiceContext } from '../../../kernel/context.ts'
import { emitCoreEvent, type CoreEventName, type CoreEvents } from '../../../kernel/events.ts'
import { normalizeUuid } from '../../../kernel/service-helpers.ts'
import { recordError } from '../../errors/server/index.ts'
import type { Model } from './model.ts'

/*
 * What the entry services (collections.ts, trash.ts) say after a change committed: the core events, the reason of a
 * rebuild, and who changed it.
 */

/**
 * Tells the parts above (search, moved addresses) after a change committed. A listener that fails is logged, and the
 * others still run: the change went through, so the caller is never answered with an error and never tries again.
 */
export async function announce<K extends CoreEventName>(ctx: ServiceContext, name: K, payload: CoreEvents[K]): Promise<void> {
  await emitCoreEvent(ctx, name, payload, async (error) => {
    await recordError(ctx, { source: 'hook', scope: name, error }).catch(() => null)
  })
}

export const rebuildReason = (model: Model, verb: string, title: string) => `${verb} ${model.config.labels.singular.toLowerCase()} "${title}"`

/** A real user id for `*_by` columns (the CLI's system actor has no row). */
export const userIdOf = (ctx: ServiceContext) => (ctx.actor && normalizeUuid(ctx.actor.id) !== '00000000-0000-0000-0000-000000000000' ? ctx.actor.id : null)

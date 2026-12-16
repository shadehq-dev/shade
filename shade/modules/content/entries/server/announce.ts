import type { ServiceContext } from '../../../../kernel/context.ts'
import { normalizeUuid } from '../../../../kernel/service-helpers.ts'
import type { Model } from './model.ts'

/*
 * What the entry services (collections.ts, trash.ts) say about a change: the reason of a rebuild, and who changed it.
 * What happened goes out as an event of the bus, in the change's transaction (`events.ts`, decision 0014).
 */

export const rebuildReason = (model: Model, verb: string, title: string) => `${verb} ${model.config.labels.singular.toLowerCase()} "${title}"`

/** A real user id for `*_by` columns (the CLI's system actor has no row). */
export const accountIdOf = (ctx: ServiceContext) => (ctx.actor && normalizeUuid(ctx.actor.id) !== '00000000-0000-0000-0000-000000000000' ? ctx.actor.id : null)

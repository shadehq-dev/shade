import type { ServiceContext } from '../../../kernel/context.ts'
import { emitCoreEvent, type CoreEvents } from '../../../kernel/events.ts'
import { normalizeUuid } from '../../../kernel/service-helpers.ts'
import { clearContentTags, entryTags } from '../../cache/server/index.ts'
import { recordError } from '../../errors/server/index.ts'
import type { Model } from './model.ts'

/*
 * What the entry services (collections.ts, trash.ts) say after a change committed: the core events, the reason of a
 * rebuild, and who changed it.
 */

/** The core events entries sends. */
type EntryEvent = 'entry.saved' | 'entry.published' | 'entry.unpublished' | 'entry.deleted'

/**
 * Tells the parts above (search, moved addresses) after a change committed, once the plugins' cache dropped what it
 * kept of the entry and its collection (decision 0003 point 3: its tags `entry:<slug>:<id>` and `collection:<slug>`). A
 * listener that fails is logged, and the others still run: the change went through, so the caller is never answered
 * with an error and never tries again.
 */
export async function announce<K extends EntryEvent>(ctx: ServiceContext, name: K, payload: CoreEvents[K]): Promise<void> {
  const changed: CoreEvents[EntryEvent] = payload
  await clearContentTags(ctx, entryTags(changed.collection, 'id' in changed ? changed.id : changed.entry.id))
  await emitCoreEvent(ctx, name, payload, async (error) => {
    await recordError(ctx, { source: 'hook', scope: name, error }).catch(() => null)
  })
}

export const rebuildReason = (model: Model, verb: string, title: string) => `${verb} ${model.config.labels.singular.toLowerCase()} "${title}"`

/** A real user id for `*_by` columns (the CLI's system actor has no row). */
export const userIdOf = (ctx: ServiceContext) => (ctx.actor && normalizeUuid(ctx.actor.id) !== '00000000-0000-0000-0000-000000000000' ? ctx.actor.id : null)

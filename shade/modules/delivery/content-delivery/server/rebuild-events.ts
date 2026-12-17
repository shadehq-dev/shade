import type { ServiceContext } from '../../../../kernel/context.ts'
import { subscribe, type ShadeEvent } from '../../../../kernel/events/index.ts'
import { rebuildReason, resolveModel, type EntryEventData, type Model } from '../../../content/entries/server/index.ts'
import { hasAddresses } from '../../../content/paths/server/index.ts'
import { buildsHere } from '../../../../kernel/rebuild-lease.ts'
import { rebuildPortNow, rebuildPortQuiet } from './rebuild-port.ts'

/*
 * The rebuild trigger hears the entries (decision 0014 point 6): a durable subscriber of their events asks for the
 * rebuild on the worker, so a request that stops after its change committed still rebuilds. It asks when published
 * content changed: a publish or unpublish of a collection on the public API, a deletion of a live entry, and a save of
 * a collection without drafts (live at once). A publish of a collection with addresses is asked for by the path moves
 * instead, after they followed the addresses (`paths/server/moves.ts`), and the trigger waits for those moves'
 * deliveries (the website module's redirects) before it builds. With more than one worker, only the one that holds the
 * rebuild lease claims these deliveries (`kernel/rebuild-lease.ts`), so its trigger hears every one.
 */

/** The model of an event's collection, or undefined once it is gone. */
function modelOf(collection: string): Model | undefined {
  try {
    return resolveModel(collection)
  } catch {
    return undefined
  }
}

/** Whoever caused it, for the rebuild's "requested by": a team member, never a token or the system. */
const memberOf = (event: ShadeEvent) => (event.causedBy?.kind === 'member' ? event.causedBy.id : null)

const VERBS = { saved: 'update', published: 'publish', unpublished: 'unpublish', deleted: 'delete' } as const

/**
 * Whether an entry's event changes what visitors see now: a publish without addresses (with them, paths asks once its
 * moves are written), every unpublish, a delete of a live entry, a save without drafts.
 */
function asksRebuild(verb: keyof typeof VERBS, model: Model, data: Partial<EntryEventData>): boolean {
  if (verb === 'published') return !hasAddresses(model.slug)
  if (verb === 'unpublished') return true
  if (verb === 'deleted') return data.status === 'published'
  return !model.drafts
}

for (const verb of Object.keys(VERBS) as (keyof typeof VERBS)[]) {
  subscribe(`entries.entry.${verb}`, 'content-delivery.rebuild', async (ctx: ServiceContext, event) => {
    const data = event.data as { collection: string, entry?: unknown } & Partial<EntryEventData>
    const model = modelOf(data.collection)
    if (!model?.config.publicApi) return
    if (!asksRebuild(verb, model, data)) return
    const reasonVerb = verb === 'saved' ? data.change ?? VERBS.saved : VERBS[verb]
    rebuildPortNow(ctx).request(rebuildReason(model, reasonVerb, data.title ?? ''), memberOf(event))
  }, { claimsHere: ctx => buildsHere(rebuildPortQuiet(ctx)) })
}

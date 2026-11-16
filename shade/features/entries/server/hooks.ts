// The hooks this part fires (decision 0004: the part that fires a hook declares it on the kernel's `HookPayloads`):
// each an alias of one of its events until 0.1.0 (decision 0051 point 5), with the payload it always had. Loaded by its
// service and by `exports/manifest-parts.ts`.
import { registerHookAlias, type ShadeEvent } from '../../events/server/index.ts'
import type { Entry } from '../shared/entries.ts'

declare module '../../../kernel/hooks' {
  /** The entry hooks: plugins' durable subscriptions to the entry events, as the plugin (decision 0051). */
  interface HookPayloads {
    /** Any collection: a new version of an entry was saved (collections without drafts: every save). */
    onEntrySave: { collection: string, entry: Entry }
    onEntryPublish: { collection: string, entry: Entry }
    onEntryUnpublish: { collection: string, entry: Entry }
    onEntryDelete: { collection: string, id: string }
  }
}

/** The full view of an entry event (`events.ts`): the entry at its version, or null once purged. */
const full = (event: ShadeEvent) => event.data as { collection: string, entry: Entry | null }
// The hooks' payloads as they always were: the collection and the entry.
const withEntry = (event: ShadeEvent) => (full(event).entry ? { collection: full(event).collection, entry: full(event).entry } : null)

registerHookAlias('onEntrySave', 'entries.entry.saved', withEntry)
registerHookAlias('onEntryPublish', 'entries.entry.published', withEntry)
registerHookAlias('onEntryUnpublish', 'entries.entry.unpublished', withEntry)
registerHookAlias('onEntryDelete', 'entries.entry.deleted', event => ({ collection: full(event).collection, id: event.subject.id }))

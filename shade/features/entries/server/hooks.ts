// The hooks this part fires (decision 0004: the part that fires a hook declares it on the kernel's
// `HookPayloads`). Types only; loaded by its service and by `exports/manifest-parts.ts`.
import type { Entry } from '../shared/entries.ts'

declare module '../../../kernel/hooks' {
  /** The entry hooks, fired by the collections service after commit (decision 0004: the part that fires a hook declares it). */
  interface HookPayloads {
    /** Any collection: a new version of an entry was saved (collections without drafts: every save). */
    onEntrySave: { collection: string, entry: Entry }
    onEntryPublish: { collection: string, entry: Entry }
    onEntryUnpublish: { collection: string, entry: Entry }
    onEntryDelete: { collection: string, id: string }
  }
}

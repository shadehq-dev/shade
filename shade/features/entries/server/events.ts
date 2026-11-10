// The core events entries sends (decision 0004: the part that sends an event declares it on the kernel's
// `CoreEvents`), after the change committed. The parts above it listen instead of being called: redirects follow
// moved addresses, pages passes them on as its page hooks.
import type { Entry } from '../shared/entries.ts'

declare module '../../../kernel/events' {
  interface CoreEvents {
    /** A new version of an entry was saved: created, saved, restored, or saved in another language (`entry.meta.locale`). */
    'entry.saved': { collection: string, entry: Entry }
    /** An entry's version went live (any collection). */
    'entry.published': { collection: string, entry: Entry }
    /** An entry was taken off the public API. */
    'entry.unpublished': { collection: string, entry: Entry }
    /** An entry was deleted; `data` is its working copy as it was. */
    'entry.deleted': { collection: string, id: string, data: Record<string, unknown> }
  }
}

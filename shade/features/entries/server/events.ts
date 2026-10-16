// The core events entries sends (decision 0048: the part that sends an event declares it on the kernel's
// `CoreEvents`), after the change committed. Publishing and redirects listen instead of being called.
import type { Entry } from '../shared/entries'

declare module '../../../platform/events' {
  interface CoreEvents {
    /** An entry's version went live (any collection). */
    'entry.published': { collection: string, entry: Entry }
    /** An entry was taken off the public API. */
    'entry.unpublished': { collection: string, entry: Entry }
    /** An entry was deleted. */
    'entry.deleted': { collection: string, id: string }
  }
}

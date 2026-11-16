// The hooks this part fires (decision 0004: the part that fires a hook declares it on the kernel's `HookPayloads`):
// each an alias of one of its events until 0.1.0 (decision 0051 point 5). Loaded by its service and by
// `exports/manifest-parts.ts`.
import { registerHookAlias } from '../../events/server/index.ts'
import type { ErrorGroup } from '../shared/errors.ts'

declare module '../../../kernel/hooks' {
  interface HookPayloads {
    /**
     * An error was recorded in the error log (decision 0019): `errors.error.reported`, heard right after it was stored,
     * never waited for and never retried (decision 0051): the group with its latest sample,
     * and whether the group is `new`, `reopened` (it was resolved) or a `repeat`. For a plugin that forwards errors to a
     * server the client chose; untrusted plugins never hear it. A failing handler is logged, never recorded again. A
     * group with `reported: 'browser'` (a site's error, a plugin's admin part reported from an editor's browser) holds
     * the browser's text, or an attacker's: forward it as such, and never quote it in a message to people.
     */
    onErrorReported: { group: ErrorGroup, occurrence: 'new' | 'reopened' | 'repeat' }
  }
}

registerHookAlias('onErrorReported', 'errors.error.reported', event => event.data, { repair: 'the error log keeps the group: a forwarder that missed it sends the next occurrence' })

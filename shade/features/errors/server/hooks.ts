// The hooks this part fires (decision 0004: the part that fires a hook declares it on the kernel's
// `HookPayloads`). Types only; loaded by its service and by `exports/manifest-parts.ts`.
import type { ErrorGroup } from '../shared/errors.ts'

declare module '../../../kernel/hooks' {
  interface HookPayloads {
    /**
     * An error was recorded in the error log (decision 0019), after it was stored: the group with its latest sample,
     * and whether the group is `new`, `reopened` (it was resolved) or a `repeat`. For a plugin that forwards errors to a
     * server the client chose; untrusted plugins never hear it. A failing handler is logged, never recorded again. A
     * group with `reported: 'browser'` (a site's error, a plugin's admin part reported from an editor's browser) holds
     * the browser's text, or an attacker's: forward it as such, and never quote it in a message to people.
     */
    onErrorReported: { group: ErrorGroup, occurrence: 'new' | 'reopened' | 'repeat' }
  }
}

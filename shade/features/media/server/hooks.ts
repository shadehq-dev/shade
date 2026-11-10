// The hooks this part fires (decision 0004: the part that fires a hook declares it on the kernel's
// `HookPayloads`). Types only; loaded by its service and by `exports/manifest-parts.ts`.
import type { Media } from '../shared/media.ts'

declare module '../../../kernel/hooks' {
  /** Fired by the media service after an upload. */
  interface HookPayloads {
    onMediaUpload: { media: Media }
  }
}

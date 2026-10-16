// The hooks this part fires (decision 0048: the part that fires a hook declares it on the kernel's
// `HookPayloads`). Types only; loaded by its service and by `exports/plugin-slots.ts`.
import type { Media } from '../shared/media'

declare module '../../../platform/hooks' {
  /** Fired by the media service after an upload. */
  interface HookPayloads {
    onMediaUpload: { media: Media }
  }
}

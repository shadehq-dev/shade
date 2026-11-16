// The hooks this part fires (decision 0004: the part that fires a hook declares it on the kernel's `HookPayloads`):
// each an alias of one of its events until 0.1.0 (decision 0051 point 5). Loaded by its service and by
// `exports/manifest-parts.ts`.
import { registerHookAlias } from '../../events/server/index.ts'
import type { Media } from '../shared/media.ts'

declare module '../../../kernel/hooks' {
  /** After an upload: plugins' durable subscriptions to `media.file.uploaded`, as the plugin (decision 0051). */
  interface HookPayloads {
    onMediaUpload: { media: Media }
  }
}

registerHookAlias('onMediaUpload', 'media.file.uploaded', (event) => {
  const { media } = event.data as { media: Media | null }
  return media ? { media } : null
})

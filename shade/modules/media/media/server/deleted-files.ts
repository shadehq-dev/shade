import { requiredFilesPort } from '../../../../kernel/service-ports.ts'
import * as z from 'zod'
import { inTransaction, type ServiceContext } from '../../../../kernel/context.ts'
import { log } from '../../../../kernel/log.ts'
import { defineEvent, emitEvents } from '../../../../kernel/events/index.ts'

/*
 * A stored file was deleted (decision 0016 point 11.3; 0002's extension point D5, decision 0014): one event per file,
 * `media.file.deleted`, with its public address. Content delivery's purge subscribes, so a CDN in front of the media files
 * forgets it and an erased image (decision 0017) does not stay there; modules may hear it too. Media names no part
 * above it.
 */

declare module '../../../../kernel/events/shared' {
  interface EventPayloads {
    /** The deleted file's public address. */
    'media.file.deleted': { url: string }
  }
}

defineEvent({
  name: 'media.file.deleted',
  source: 'media',
  description: 'A media file was deleted from storage',
  data: z.strictObject({ url: z.string() }),
  external: z.object({ url: z.string() })
})

/** Writes `media.file.deleted` for each of the files of `keys`, just deleted from storage. Never throws. */
export async function mediaFilesDeleted(ctx: ServiceContext, keys: readonly string[]): Promise<void> {
  if (!keys.length) return
  try {
    await inTransaction(ctx, async (tx) => {
      await emitEvents(tx, keys.map(key => ({ name: 'media.file.deleted', subject: { type: 'file', id: key }, data: { url: requiredFilesPort(ctx).url(key) } })))
    })
  } catch (error) {
    log.error('deleted media files: their events were not written', { error })
  }
}

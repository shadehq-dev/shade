import type { ServiceContext } from '../../../kernel/context.ts'
import { log } from '../../../kernel/log.ts'

/*
 * Who hears of a stored file that was deleted (decision 0017 point 11.3): publishing purges a deleted file's address
 * from a CDN in front of the media files, so an erased image (decision 0018) does not stay on it. Media names no part
 * above it: publishing registers its listener through media's front door.
 */

/** Hears the public addresses of files that were just deleted from storage; its errors are logged, never thrown. */
export type DeletedFilesListener = (ctx: ServiceContext, urls: string[]) => Promise<void>

const listeners = new Set<DeletedFilesListener>()

/** Adds a listener for deleted media files (publishing's purge, at import). */
export function onMediaFilesDeleted(listener: DeletedFilesListener): void {
  listeners.add(listener)
}

/** Tells every listener the addresses of the files of `keys`, just deleted. Never throws. */
export async function mediaFilesDeleted(ctx: ServiceContext, keys: readonly string[]): Promise<void> {
  if (!keys.length || !listeners.size) return
  let urls: string[]
  try {
    urls = keys.map(key => ctx.files.url(key))
  } catch (error) {
    log.error('deleted media files: no address', { error })
    return
  }
  for (const listener of listeners) {
    await listener(ctx, urls).catch((error: unknown) => log.error('deleted media files: a listener failed', { error }))
  }
}

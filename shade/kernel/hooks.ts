import type { ServiceContext } from './context.ts'

/**
 * Payload per hook of a plugin's manifest part `hooks`: each hook is an alias of a catalog event until 0.1.0, heard as a
 * subscription of the plugin's (decision 0051, `registerHookAlias`). Empty here: the part that fires a hook adds
 * it (module augmentation, decision 0004), so the kernel names no feature. Entries add `onEntry*`
 * (entries/shared/entries.ts), pages `onPage*`, `onPublish`, `onUnpublish` (pages/shared/pages.ts), media
 * `onMediaUpload` (media/shared/media.ts).
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled by module augmentation
export interface HookPayloads {}

export type HookName = keyof HookPayloads

export type HookHandler<K extends HookName> = (ctx: ServiceContext, payload: HookPayloads[K]) => void | Promise<void>

export type HookHandlers = { [K in HookName]?: HookHandler<K> }

import type { Entry } from '../features/entries/shared/entries'
import type { Media } from '../features/media/shared/media'
import type { Page, PageVersion } from '../features/pages/shared/pages'
import type { ServiceContext } from './context'

/** Payload per lifecycle hook. Hooks run after the transaction commits. */
export interface HookPayloads {
  /** Any collection: a new version of an entry was saved (collections without drafts: every save). */
  onEntrySave: { collection: string, entry: Entry }
  onEntryPublish: { collection: string, entry: Entry }
  onEntryUnpublish: { collection: string, entry: Entry }
  onEntryDelete: { collection: string, id: string }
  /** Page-specific conveniences, fired by the pages facade in addition to the entry hooks. */
  /** A new page version was saved (saveDraft, restore, createPage). */
  onPageSave: { page: Page, version: PageVersion }
  onPublish: { page: Page, version: PageVersion }
  onUnpublish: { page: Page }
  onPageDelete: { pageId: string, slug: string, title: string }
  onMediaUpload: { media: Media }
}

export type HookName = keyof HookPayloads

export type HookHandler<K extends HookName> = (ctx: ServiceContext, payload: HookPayloads[K]) => void | Promise<void>

export type HookHandlers = { [K in HookName]?: HookHandler<K> }

/** What services call. Provided through `ServiceContext.hooks`. */
export interface HookRunner {
  /**
   * Runs every registered handler for `name`, in module order. A failing handler is logged and does
   * not affect the others or the calling service (the change is already committed).
   */
  run<K extends HookName>(ctx: ServiceContext, name: K, payload: HookPayloads[K]): Promise<void>
}

/** Runner without handlers (no modules, tests, CLI). */
export const noopHooks: HookRunner = {
  run: async () => {}
}

/**
 * Builds a runner from each module's `hooks`.
 * - Keep handlers grouped per hook name, in the order modules were loaded.
 * - Run them sequentially; catch and report errors via `onError(moduleName, hookName, error)`.
 * - Each handler receives the caller's ctx unchanged (modules act with the user's permissions).
 */
export function createHookRunner(
  _modules: readonly { name: string, hooks?: HookHandlers }[],
  _onError: (moduleName: string, hook: HookName, error: unknown) => void
): HookRunner {
  // TODO(07-modules)
  throw new Error('Not implemented')
}

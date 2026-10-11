import type { Entry } from '../features/entries/shared/entries'
import type { Media } from '../features/media/shared/media'
import type { Page, PageVersion } from '../features/pages/shared/pages'
import type { ServiceContext } from './context'
import { isPluginOn } from './plugins/switch'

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
 * - Handlers are grouped per hook name, in the order modules were loaded.
 * - They run one after another; an error is reported via `onError(pluginName, hookName, error)` and the next
 *   handler still runs.
 * - Each handler receives the caller's ctx unchanged (modules act with the user's permissions).
 * - Handlers of plugins that are switched off are skipped (decision 0011).
 */
export function createHookRunner(
  modules: readonly { name: string, hooks?: HookHandlers }[],
  onError: (pluginName: string, hook: HookName, error: unknown) => void
): HookRunner {
  const handlers = new Map<HookName, { module: string, handler: HookHandler<HookName> }[]>()
  for (const module of modules) {
    for (const [name, handler] of Object.entries(module.hooks ?? {}) as [HookName, HookHandler<HookName>][]) {
      handlers.set(name, [...handlers.get(name) ?? [], { module: module.name, handler }])
    }
  }
  return {
    async run(ctx, name, payload) {
      for (const { module, handler } of handlers.get(name) ?? []) {
        if (!isPluginOn(module)) continue
        try {
          await (handler as HookHandler<typeof name>)(ctx, payload)
        } catch (error) {
          onError(module, name, error)
        }
      }
    }
  }
}

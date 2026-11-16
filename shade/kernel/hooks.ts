import { forPlugin, type ServiceContext } from './context.ts'
import { span } from './trace.ts'
import { isPluginOn } from './plugins/switch.ts'

/**
 * Payload per lifecycle hook. Hooks run after the transaction commits. Empty here: the part that fires a hook adds
 * it (module augmentation, decision 0004), so the kernel names no feature. Entries add `onEntry*`
 * (entries/shared/entries.ts), pages `onPage*`, `onPublish`, `onUnpublish` (pages/shared/pages.ts), media
 * `onMediaUpload` (media/shared/media.ts).
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled by module augmentation
export interface HookPayloads {}

export type HookName = keyof HookPayloads

export type HookHandler<K extends HookName> = (ctx: ServiceContext, payload: HookPayloads[K]) => void | Promise<void>

export type HookHandlers = { [K in HookName]?: HookHandler<K> }

/** What services called, through `ServiceContext.hooks`; unused since decision 0051's part 4, to be removed. */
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
 * - Each handler receives the caller's ctx with its own `plugin` (`forPlugin`): it acts with the editor's, token's or
 *   system's rights, never more. When the caller is another plugin acting as itself, the handler acts as its own
 *   plugin instead, with its own `uses` (decision 0008), never with the plugin that caused the event.
 * - Handlers of plugins that are switched off are skipped (decision 0007).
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
          await span(`hook ${name}`, { hook: name, plugin: module }, () => (handler as HookHandler<typeof name>)(forPlugin(ctx, module), payload))
        } catch (error) {
          onError(module, name, error)
        }
      }
    }
  }
}

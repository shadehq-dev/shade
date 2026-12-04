import type { ComputedRef, InjectionKey } from 'vue'
import { PLUGIN_ROOT_ATTRIBUTE, modulePortalId, type AdminPartKind } from '@shadestack/core/schema'

/** Parts whose error was reported while the admin is open, with its message: each is reported once. */
const reported = new Set<string>()

/**
 * Sends a module part's error to the error log (decision 0012; POST /api/errors/plugin-parts), once per part and
 * message while the admin is open, and to the console. Only the error and the admin's path go: never the screen's
 * data. A report that cannot be sent is dropped.
 */
export function reportModulePartError(part: { plugin: string, kind: AdminPartKind, id: string }, error: unknown, path: string): void {
  console.error(`[plugins] the ${part.kind} "${part.id}" of the ${part.plugin} plugin failed`, error)
  const thrown = error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'Unknown error')
  const key = `${part.plugin}/${part.kind}/${part.id}/${thrown.message}`
  if (reported.has(key)) return
  reported.add(key)
  void $fetch('/api/errors/plugin-parts', {
    method: 'POST',
    body: {
      plugin: part.plugin,
      part: part.kind,
      id: part.id,
      name: thrown.name.slice(0, 100),
      message: (thrown.message || 'Unknown error').slice(0, 1000),
      ...(thrown.stack ? { stack: thrown.stack.slice(0, 8000) } : {}),
      path: path.split(/[?#]/)[0]!.slice(0, 500) || '/'
    }
  }).catch(() => {})
}

/** The module whose markup a component is in (ModuleScope), or null in the admin's own screens. */
export const PLUGIN_SCOPE_KEY: InjectionKey<ComputedRef<string | null>> = Symbol('shade-plugin-scope')

/**
 * The container at the end of the page where a module's modals, menus and popovers open, marked as the module's
 * (decision 0012), so its stylesheet applies there too. Made the first time it is needed.
 */
export function modulePortal(plugin: string): HTMLElement {
  const id = modulePortalId(plugin)
  const found = document.getElementById(id)
  if (found) return found
  const container = document.createElement('div')
  container.id = id
  container.setAttribute(PLUGIN_ROOT_ATTRIBUTE, plugin)
  document.body.append(container)
  return container
}

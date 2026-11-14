import type { Component } from 'vue'
import type { DashboardModule, FieldDescriptor, PluginWidgetSize } from '@shadestack/core/schema'
import DashboardEditedLately from '~/components/dashboard/DashboardEditedLately.vue'
import DashboardGreeting from '~/components/dashboard/DashboardGreeting.vue'
import DashboardReviews from '~/components/dashboard/DashboardReviews.vue'
import DashboardWaiting from '~/components/dashboard/DashboardWaiting.vue'

/** A module the dashboard can show (decision 0009 point 22): core's own or a plugin's widget. */
export interface DashboardModuleDefinition {
  /** `core:<name>` or `<plugin>:<id>`. */
  id: string
  /** A translation key or plain text. */
  label: string
  description?: string
  /** Its default size, and the sizes it may take. */
  size: PluginWidgetSize
  sizes: PluginWidgetSize[]
  inDefault: boolean
  settings: FieldDescriptor[]
  /** Core's: its component, in a card with its label unless `bare` (the greeting). A plugin's: its part, in a card. */
  component?: Component
  bare?: boolean
  part?: PluginPartItem
}

/**
 * The modules this editor may put on the dashboard (decision 0009 point 22): core's own, then the plugins' widgets that are on
 * and whose `requires` they may perform (usePluginParts). A layout names modules by id; one not here (a plugin off, a
 * module this editor may not see) is left out when it renders and kept in the layout.
 */
export function useDashboardModules() {
  const { widgets } = usePluginParts()
  const can = useCan()
  // Core's own, each only for an editor who may open what it shows (step D3).
  const core: DashboardModuleDefinition[] = [
    { id: 'core:greeting', label: 'app.dashboard.modules.greeting.label', description: 'app.dashboard.modules.greeting.description', size: 'wide', sizes: ['medium', 'wide'], inDefault: true, settings: [], component: DashboardGreeting, bare: true },
    ...(can('collections.forms.read') || can('content.read')
      ? [{ id: 'core:waiting', label: 'app.dashboard.modules.waiting.label', description: 'app.dashboard.modules.waiting.description', size: 'small' as const, sizes: ['small' as const, 'medium' as const], inDefault: true, settings: [], component: DashboardWaiting }]
      : []),
    ...(can('content.read')
      ? [{ id: 'core:reviews', label: 'app.dashboard.modules.reviews.label', description: 'app.dashboard.modules.reviews.description', size: 'medium' as const, sizes: ['small' as const, 'medium' as const, 'wide' as const], inDefault: false, settings: [], component: DashboardReviews }]
      : []),
    // Every team member may open some entries; the server lists only those they may read.
    { id: 'core:edited-lately', label: 'app.dashboard.modules.editedLately.label', description: 'app.dashboard.modules.editedLately.description', size: 'medium', sizes: ['medium', 'wide'], inDefault: true, settings: [], component: DashboardEditedLately }
  ]
  const modules = computed<DashboardModuleDefinition[]>(() => [
    ...core,
    ...widgets.value.map(part => ({
      id: `${part.plugin}:${part.id}`,
      label: part.label,
      ...(part.description ? { description: part.description } : {}),
      size: part.size,
      sizes: part.sizes ?? ['small', 'medium', 'wide'],
      inDefault: part.inDefault ?? true,
      settings: part.settings ?? [],
      part
    }))
  ])
  const byId = computed(() => new Map(modules.value.map(module => [module.id, module])))

  /**
   * The built-in layout (no default or own one stored): every module in the default layout, at its default size; the
   * greeting first, then the small ones, the medium and the wide, so the rows fill up (three small in a row, two medium).
   */
  const rank = { small: 0, medium: 1, wide: 2 } as const
  const builtIn = computed<DashboardModule[]>(() => modules.value
    .filter(module => module.inDefault)
    .map((module, index) => ({ module, index }))
    .sort((a, b) => Number(!a.module.bare) - Number(!b.module.bare) || rank[a.module.size] - rank[b.module.size] || a.index - b.index)
    .map(({ module }) => ({ module: module.id, size: module.size })))

  /** What a layout shows: its modules this editor has, each at a size it allows. */
  const resolve = (layout: readonly DashboardModule[]) => layout.flatMap((entry) => {
    const definition = byId.value.get(entry.module)
    if (!definition) return []
    const size = definition.sizes.includes(entry.size) ? entry.size : definition.size
    return [{ entry: { ...entry, size }, definition }]
  })

  return { modules, byId, builtIn, resolve }
}

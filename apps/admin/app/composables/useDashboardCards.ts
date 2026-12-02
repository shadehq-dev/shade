import type { Component } from 'vue'
import type { DashboardCard, FieldDescriptor, PluginWidgetSize } from '@shadestack/core/schema'
import DashboardEditedLately from '~/components/dashboard/DashboardEditedLately.vue'
import DashboardGreeting from '~/components/dashboard/DashboardGreeting.vue'

/** A card the dashboard can show (decision 0012 point 22): core's own or a plugin's widget. */
export interface DashboardCardDefinition {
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
 * The cards this editor may put on the dashboard (decision 0012 point 22): core's own, then the plugins' widgets that are on
 * and whose `requires` they may perform (usePluginParts). A layout names cards by id; one not here (a plugin off, a
 * card this editor may not see) is left out when it renders and kept in the layout.
 */
export function useDashboardCards() {
  const { widgets } = usePluginParts()
  // Core's own.
  const core: DashboardCardDefinition[] = [
    { id: 'core:greeting', label: 'app.dashboard.cards.greeting.label', description: 'app.dashboard.cards.greeting.description', size: 'wide', sizes: ['medium', 'wide'], inDefault: true, settings: [], component: DashboardGreeting, bare: true },
    // Every team member may open some entries; the server lists only those they may read.
    { id: 'core:edited-lately', label: 'app.dashboard.cards.editedLately.label', description: 'app.dashboard.cards.editedLately.description', size: 'medium', sizes: ['medium', 'wide'], inDefault: true, settings: [], component: DashboardEditedLately }
  ]
  const cards = computed<DashboardCardDefinition[]>(() => [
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
  const byId = computed(() => new Map(cards.value.map(card => [card.id, card])))

  /**
   * The built-in layout (no default or own one stored): every card in the default layout, at its default size; the
   * greeting first, then the small ones, the medium and the wide, so the rows fill up (three small in a row, two medium).
   */
  const rank = { small: 0, medium: 1, wide: 2 } as const
  const builtIn = computed<DashboardCard[]>(() => cards.value
    .filter(card => card.inDefault)
    .map((card, index) => ({ card, index }))
    .sort((a, b) => Number(!a.card.bare) - Number(!b.card.bare) || rank[a.card.size] - rank[b.card.size] || a.index - b.index)
    .map(({ card }) => ({ card: card.id, size: card.size })))

  /** What a layout shows: its cards this editor has, each at a size it allows. */
  const resolve = (layout: readonly DashboardCard[]) => layout.flatMap((entry) => {
    const definition = byId.value.get(entry.card)
    if (!definition) return []
    const size = definition.sizes.includes(entry.size) ? entry.size : definition.size
    return [{ entry: { ...entry, size }, definition }]
  })

  return { cards, byId, builtIn, resolve }
}

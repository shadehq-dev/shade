<script setup lang="ts">
import type { DashboardModule } from '@shadestack/core/schema'
import type { DashboardModuleDefinition } from '~/composables/useDashboardModules'

/**
 * A dashboard layout on its 12-column grid (decision 0012 point 22): `small` 4 columns, `medium` 6, `wide` 12, every module full
 * width on narrow screens. Each module in a card with its label (the greeting without one); a plugin's with its label, inside its error
 * boundary (PluginPart), so a failing one leaves the dashboard working. It gets its settings as the prop `settings`.
 */
defineProps<{ items: { entry: DashboardModule, definition: DashboardModuleDefinition }[] }>()
const { t, te } = useI18n()
const span = { small: 'lg:col-span-4', medium: 'lg:col-span-6', wide: 'lg:col-span-12' } as const
// The title keeps its own height and the content starts under it; a card stretched to its row's height grows at the
// bottom, not in a band between the two (Nuxt UI's card shares the height between them). The content takes the rest (a plugin's
// widget, inside its scope's `display: contents`, by `flex-1` on its own root), so it can keep its link at the foot.
const card = { container: 'lg:flex [&>:last-child]:flex-1', wrapper: 'flex-none' }
const label = (text: string) => (te(text) ? t(text) : text)
</script>

<template>
  <section :aria-label="t('app.dashboard.title')" class="grid grid-cols-1 gap-6 lg:grid-cols-12" data-testid="dashboard-modules">
    <div
      v-for="{ entry, definition } in items"
      :key="entry.module"
      :class="span[entry.size]"
      class="min-w-0"
      :data-testid="`module-${entry.module.replace(':', '-')}`"
    >
      <component :is="definition.component" v-if="definition.component && definition.bare" />
      <UPageCard
        v-else-if="definition.component"
        :title="label(definition.label)"
        variant="subtle"
        class="h-full"
        :ui="card"
      >
        <component :is="definition.component" />
      </UPageCard>
      <UPageCard
        v-else-if="definition.part"
        :title="label(definition.label)"
        variant="subtle"
        class="h-full"
        :ui="card"
        :data-testid="`widget-${definition.part.plugin}-${definition.part.id}`"
      >
        <PluginPart :part="definition.part" :attrs="{ settings: entry.settings ?? {} }" />
      </UPageCard>
    </div>
  </section>
</template>

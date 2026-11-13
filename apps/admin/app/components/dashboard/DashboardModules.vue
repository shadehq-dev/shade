<script setup lang="ts">
import type { DashboardModule } from '@shadestack/core/schema'
import type { DashboardModuleDefinition } from '~/composables/useDashboardModules'

/**
 * A dashboard layout on its 12-column grid (decision 0009 point 22): `small` 4 columns, `medium` 6, `wide` 12, every module full
 * width on narrow screens. Each module in a card with its label (the greeting without one); a plugin's with its label, inside its error
 * boundary (PluginPart), so a failing one leaves the dashboard working. It gets its settings as the prop `settings`.
 */
defineProps<{ items: { entry: DashboardModule, definition: DashboardModuleDefinition }[] }>()
const { t, te } = useI18n()
const span = { small: 'lg:col-span-4', medium: 'lg:col-span-6', wide: 'lg:col-span-12' } as const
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
      >
        <component :is="definition.component" />
      </UPageCard>
      <UPageCard
        v-else-if="definition.part"
        :title="label(definition.label)"
        variant="subtle"
        class="h-full"
        :data-testid="`widget-${definition.part.plugin}-${definition.part.id}`"
      >
        <PluginPart :part="definition.part" :attrs="{ settings: entry.settings ?? {} }" />
      </UPageCard>
    </div>
  </section>
</template>

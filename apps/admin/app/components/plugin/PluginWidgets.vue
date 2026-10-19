<script setup lang="ts">
/**
 * The dashboard's widget area (decision 0056): the plugins' cards this editor may see, each in its own error boundary
 * (PluginPart), so a failing one leaves the dashboard working. `small` takes a third of a wide dashboard, `medium`
 * two thirds, `large` all of it. Nothing at all without widgets.
 */
const { t, te } = useI18n()
const { widgets } = usePluginParts()
const span = { small: 'lg:col-span-1', medium: 'lg:col-span-2', large: 'lg:col-span-3' } as const
</script>

<template>
  <section
    v-if="widgets.length"
    :aria-label="t('app.pluginPart.widgets')"
    class="grid gap-6 lg:grid-cols-3"
    data-testid="dashboard-widgets"
  >
    <UPageCard
      v-for="widget in widgets"
      :key="`${widget.plugin}/${widget.id}`"
      :title="te(widget.label) ? t(widget.label) : widget.label"
      variant="subtle"
      :class="span[widget.size]"
      :data-testid="`widget-${widget.plugin}-${widget.id}`"
    >
      <PluginPart :part="widget" />
    </UPageCard>
  </section>
</template>

<script setup lang="ts">
import type { PluginPartItem } from '~/composables/usePluginContributions'

/**
 * One plugin's dashboard widget, entry panel, settings section or entry slot (decision 0009), inside an error boundary of its own:
 * when its component fails to load, or throws while it sets up, renders, runs a hook, a watcher or an event handler,
 * it is replaced by a short notice and the rest of the screen goes on. The error goes to the error log as
 * `plugin:<name>` (POST /api/errors/plugin-parts), once per part and message while the admin is open, and to the
 * console. Errors the plugin's code raises outside Vue (a timer, a promise nobody waits for) are not Vue's to catch.
 * It loads in a Suspense of its own, so a slow part never holds up the screen, and inside the plugin's own markup
 * (PluginScope), where its package's stylesheet applies.
 */
const props = defineProps<{
  part: PluginPartItem
  /** Passed to the part's component: an entry panel's `entry` and `collection`, a settings section's `plugin`. */
  attrs?: Record<string, unknown>
  /** In a row of buttons or badges (the entry editor's slots): a small badge says it failed, and nothing stands in while it loads. */
  compact?: boolean
}>()

const { t, te } = useI18n()
const route = useRoute()
const label = computed(() => te(props.part.label) ? t(props.part.label) : props.part.label)
const failed = ref(false)
const component = defineAsyncComponent({ loader: props.part.load, suspensible: true })

onErrorCaptured((error) => {
  if (!failed.value) {
    failed.value = true
    reportPluginPartError(props.part, error, route.path)
  }
  // Handled here: the screen around it does not fail.
  return false
})
</script>

<template>
  <UBadge
    v-if="failed && compact"
    color="error"
    variant="subtle"
    icon="i-lucide-triangle-alert"
    :label="label"
    :title="`${t('app.pluginPart.failed', { name: label })} ${t('app.pluginPart.failedHelp', { plugin: part.plugin })}`"
    :data-testid="`plugin-part-failed-${part.plugin}-${part.id}`"
  />
  <UAlert
    v-else-if="failed"
    color="error"
    variant="subtle"
    icon="i-lucide-triangle-alert"
    :title="t('app.pluginPart.failed', { name: label })"
    :description="t('app.pluginPart.failedHelp', { plugin: part.plugin })"
    :data-testid="`plugin-part-failed-${part.plugin}-${part.id}`"
  />
  <Suspense v-else>
    <PluginScope :plugin="part.plugin">
      <component :is="component" v-bind="attrs" />
    </PluginScope>
    <template #fallback>
      <USkeleton v-if="!compact" class="h-16 w-full" />
    </template>
  </Suspense>
</template>

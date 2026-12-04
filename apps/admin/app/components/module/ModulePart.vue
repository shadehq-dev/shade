<script setup lang="ts">
import type { ModulePartItem } from '~/composables/useModuleContributions'

/**
 * One module's dashboard widget, entry panel, settings section or entry slot (decision 0012), inside an error boundary of its own:
 * when its component fails to load, or throws while it sets up, renders, runs a hook, a watcher or an event handler,
 * it is replaced by a short notice and the rest of the screen goes on. The error goes to the error log as
 * `package:<name>` (POST /api/errors/module-parts), once per part and message while the admin is open, and to the
 * console. Errors the module's code raises outside Vue (a timer, a promise nobody waits for) are not Vue's to catch.
 * It loads in a Suspense of its own, so a slow part never holds up the screen, and inside the module's own markup
 * (ModuleScope), where its package's stylesheet applies.
 */
const props = defineProps<{
  part: ModulePartItem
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
    reportModulePartError(props.part, error, route.path)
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
    :title="`${t('app.modulePart.failed', { name: label })} ${t('app.modulePart.failedHelp', { plugin: part.plugin })}`"
    :data-testid="`plugin-part-failed-${part.plugin}-${part.id}`"
  />
  <UAlert
    v-else-if="failed"
    color="error"
    variant="subtle"
    icon="i-lucide-triangle-alert"
    :title="t('app.modulePart.failed', { name: label })"
    :description="t('app.modulePart.failedHelp', { plugin: part.plugin })"
    :data-testid="`plugin-part-failed-${part.plugin}-${part.id}`"
  />
  <Suspense v-else>
    <ModuleScope :plugin="part.plugin">
      <component :is="component" v-bind="attrs" />
    </ModuleScope>
    <template #fallback>
      <USkeleton v-if="!compact" class="h-16 w-full" />
    </template>
  </Suspense>
</template>

<script setup lang="ts">
import type { PluginImpact } from '../../shared/plugins'

/**
 * The guided turn-off (decision 0007):
 * 1. Impact: its collections, plugins that need it, the data that is kept, and the plugin's own checks (a blocking
 *    one stops here).
 * 2. Optional export of its data.
 * 3. When it holds data: type its name to confirm.
 */
const props = defineProps<{ name: string, title: string }>()
const emit = defineEmits<{ close: [], done: [] }>()

const { t, te } = useI18n()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const { data: impact, error } = await useFetch<PluginImpact>(`/api/plugins/catalog/${props.name}/impact`)
const confirmText = ref('')
const exported = ref(false)
/** Where its item pages send visitors while it is off; empty for no redirects. */
const redirectTo = ref('/')

const blocked = computed(() => !!impact.value && (impact.value.guards.some(guard => guard.level === 'block') || impact.value.requiredBy.length > 0))
const confirmed = computed(() => !impact.value?.holdsData || confirmText.value.trim() === props.name)
const rowCount = computed(() => impact.value?.data.reduce((sum, table) => sum + table.rows, 0) ?? 0)
const message = (text: string) => (te(text) ? t(text) : text)
/** A plugin's translated title (`<camelName>.plugin.title`), or its name. */
const titleNamed = (name: string) => {
  const key = `${name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())}.plugin.title`
  return te(key) ? t(key) : name
}

const { busy: busy, run: turnOff } = useApiAction(async () => {
  await $fetch(`/api/plugins/catalog/${props.name}/turn-off`, { method: 'POST', body: { confirm: confirmText.value.trim() || undefined, exported: exported.value, ...(impact.value?.itemPages && redirectTo.value.trim() ? { redirectItemsTo: redirectTo.value.trim() } : {}) } })
  emit('done')
}, { failed: 'pluginManager.switchFailed' })
</script>

<template>
  <UModal v-model:open="open" :title="t('pluginManager.off.title', { name: title })" :ui="{ content: 'max-w-xl' }">
    <template #body>
      <UAlert
        v-if="error"
        color="error"
        variant="subtle"
        :title="apiErrorMessage(error)"
      />
      <div v-else-if="impact" class="flex flex-col gap-4 text-sm" data-testid="plugin-impact">
        <p class="text-muted">
          {{ t('pluginManager.off.description') }}
        </p>

        <UAlert
          v-for="(guard, index) in impact.guards"
          :key="index"
          :color="guard.level === 'block' ? 'error' : 'warning'"
          variant="subtle"
          :title="message(guard.message)"
        />
        <UAlert
          v-if="impact.requiredBy.length"
          color="error"
          variant="subtle"
          :title="t('pluginManager.turnOff.requiredBy', { names: impact.requiredBy.map(titleNamed).join(', ') })"
        />

        <section v-if="impact.items.some(item => item.count > 0)" class="flex flex-col gap-1">
          <h3 class="font-medium text-highlighted">
            {{ t('pluginManager.turnOff.items') }}
          </h3>
          <p v-for="item in impact.items" :key="item.collection" class="text-muted">
            {{ t('pluginManager.turnOff.itemCount', { label: item.label }, item.count) }}
          </p>
          <UFormField
            v-if="impact.itemPages"
            :label="t('pluginManager.turnOff.redirect', impact.itemPages)"
            :help="t('pluginManager.turnOff.redirectHelp')"
            name="redirectItemsTo"
          >
            <UInput v-model="redirectTo" placeholder="/" class="w-full font-mono" />
          </UFormField>
        </section>

        <section v-if="impact.holdsData" class="flex flex-col gap-2">
          <h3 class="font-medium text-highlighted">
            {{ t('pluginManager.turnOff.dataKept') }}
          </h3>
          <p class="text-muted">
            {{ t('pluginManager.turnOff.dataKeptHelp', rowCount) }}
          </p>
          <UButton
            :to="`/api/plugins/catalog/${name}/export`"
            external
            download
            target="_blank"
            color="neutral"
            variant="outline"
            icon="i-lucide-download"
            class="w-fit"
            :label="t('pluginManager.export')"
            @click="exported = true"
          />
          <UFormField :label="t('pluginManager.turnOff.confirm', { name, title })" name="confirm">
            <UInput v-model="confirmText" autocomplete="off" class="w-full" />
          </UFormField>
        </section>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          :label="t('common.actions.cancel')"
          @click="open = false"
        />
        <UButton
          color="error"
          :label="t('pluginManager.off.confirm')"
          :loading="busy"
          :disabled="!impact || blocked || !confirmed"
          @click="turnOff"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { ModuleImpact } from '../../shared/modules'

/**
 * The guided turn-off (decision 0011):
 * 1. Impact: its collections, modules that need it, the data that is kept, and the module's own checks (a blocking
 *    one stops here).
 * 2. Optional export of its data.
 * Nothing is deleted (its data is kept), so the name isn't typed: Uninstall asks for that.
 */
const props = defineProps<{ name: string, title: string }>()
const emit = defineEmits<{ close: [], done: [] }>()

const { t, te } = useI18n()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const { data: impact, error } = await useFetch<ModuleImpact>(`/api/packages/catalog/${props.name}/impact`)
const exported = ref(false)
/** Where its item pages send visitors while it is off; empty for no redirects. */
const redirectTo = ref('/')

const blocked = computed(() => !!impact.value && (impact.value.guards.some(guard => guard.level === 'block') || impact.value.requiredBy.length > 0))
const rowCount = computed(() => impact.value?.data.reduce((sum, table) => sum + table.rows, 0) ?? 0)
const message = (text: string) => (te(text) ? t(text) : text)
/** A module's own title, else its name in words. */
const titleNamed = useModuleTitle()

const { busy: busy, run: turnOff } = useApiAction(async () => {
  await $fetch(`/api/packages/catalog/${props.name}/turn-off`, { method: 'POST', body: { exported: exported.value, ...(impact.value?.itemPages && redirectTo.value.trim() ? { redirectItemsTo: redirectTo.value.trim() } : {}) } })
  emit('done')
}, { failed: 'packages.switchFailed' })
</script>

<template>
  <UModal
    v-model:open="open"
    :dismissible="!busy"
    :close="!busy"
    :title="t('packages.off.title', { name: title })"
    :ui="{ content: 'max-w-xl' }"
  >
    <template #body>
      <UAlert
        v-if="error"
        color="error"
        variant="subtle"
        :title="apiErrorMessage(error)"
      />
      <div v-else-if="impact" class="flex flex-col gap-4 text-sm" data-testid="plugin-impact">
        <p class="text-muted">
          {{ t('packages.off.description') }}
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
          :title="t('packages.turnOff.requiredBy', { names: impact.requiredBy.map(titleNamed).join(', ') })"
        />

        <section v-if="impact.items.some(item => item.count > 0)" class="flex flex-col gap-1">
          <h3 class="font-medium text-highlighted">
            {{ t('packages.turnOff.items') }}
          </h3>
          <p v-for="item in impact.items" :key="item.collection" class="text-muted">
            {{ t('packages.turnOff.itemCount', { label: item.label }, item.count) }}
          </p>
          <UFormField
            v-if="impact.itemPages"
            :label="t('packages.turnOff.redirect', impact.itemPages)"
            :help="t('packages.turnOff.redirectHelp')"
            name="redirectItemsTo"
          >
            <UInput v-model="redirectTo" placeholder="/" class="w-full font-mono" />
          </UFormField>
        </section>

        <section v-if="impact.holdsData" class="flex flex-col gap-2">
          <h3 class="font-medium text-highlighted">
            {{ t('packages.turnOff.dataKept') }}
          </h3>
          <p class="text-muted">
            {{ t('packages.turnOff.dataKeptHelp', rowCount) }}
          </p>
          <UButton
            :to="`/api/packages/catalog/${name}/export`"
            external
            download
            target="_blank"
            color="neutral"
            variant="outline"
            icon="i-lucide-download"
            class="w-fit"
            :label="t('packages.export')"
            @click="exported = true"
          />
        </section>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          :label="t('common.actions.cancel')"
          :disabled="busy"
          @click="open = false"
        />
        <UButton
          color="error"
          :label="t('packages.off.confirm')"
          :loading="busy"
          :disabled="!impact || blocked"
          @click="turnOff"
        />
      </div>
    </template>
  </UModal>
</template>

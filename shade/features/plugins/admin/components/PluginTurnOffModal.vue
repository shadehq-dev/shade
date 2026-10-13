<script setup lang="ts">
import type { PluginImpact } from '../../shared/plugins'

/**
 * The guided turn-off (decision 0011):
 * 1. Impact: pages using its blocks, its collections, plugins that need it, the data that is kept, and the
 *    plugin's own checks (a blocking one stops here).
 * 2. Choices: keep its blocks hidden in pages, or remove them (new versions, restorable from history).
 * 3. Optional export of its data.
 * 4. When it holds data: type its name to confirm.
 */
const props = defineProps<{ name: string, title: string }>()
const emit = defineEmits<{ close: [], done: [] }>()

const { t, te } = useI18n()
const toast = useToast()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const { data: impact, error } = await useFetch<PluginImpact>(`/api/plugin-catalog/${props.name}/impact`)
const blocks = ref<'hide' | 'remove'>('hide')
const confirmText = ref('')
const exported = ref(false)
/** Where its item pages send visitors while it is off; empty for no redirects. */
const redirectTo = ref('/')
const busy = ref(false)

const blocked = computed(() => !!impact.value && (impact.value.guards.some(guard => guard.level === 'block') || impact.value.requiredBy.length > 0))
const confirmed = computed(() => !impact.value?.holdsData || confirmText.value.trim() === props.name)
const rowCount = computed(() => impact.value?.data.reduce((sum, table) => sum + table.rows, 0) ?? 0)
const message = (text: string) => (te(text) ? t(text) : text)
/** A plugin's translated title (`<camelName>.plugin.title`), or its name. */
const titleNamed = (name: string) => {
  const key = `${name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())}.plugin.title`
  return te(key) ? t(key) : name
}

const blockOptions = computed(() => [
  { value: 'hide', label: t('plugins.turnOff.blocks.hide'), description: t('plugins.turnOff.blocks.hideHelp') },
  { value: 'remove', label: t('plugins.turnOff.blocks.remove'), description: t('plugins.turnOff.blocks.removeHelp') }
])

function entryLink(use: PluginImpact['blocks'][number]): string {
  return use.collection === 'pages' ? `/pages/${use.id}` : `/collections/${use.collection}/${use.id}`
}

async function turnOff() {
  busy.value = true
  try {
    await $fetch(`/api/plugin-catalog/${props.name}/turn-off`, { method: 'POST', body: { blocks: blocks.value, confirm: confirmText.value.trim() || undefined, exported: exported.value, ...(impact.value?.itemPages && redirectTo.value.trim() ? { redirectItemsTo: redirectTo.value.trim() } : {}) } })
    emit('done')
  } catch (cause) {
    toast.add({ title: t('plugins.switchFailed'), description: apiErrorMessage(cause), color: 'error' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="t('plugins.off.title', { name: title })" :ui="{ content: 'max-w-xl' }">
    <template #body>
      <UAlert
        v-if="error"
        color="error"
        variant="subtle"
        :title="apiErrorMessage(error)"
      />
      <div v-else-if="impact" class="flex flex-col gap-4 text-sm" data-testid="plugin-impact">
        <p class="text-muted">
          {{ t('plugins.off.description') }}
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
          :title="t('plugins.turnOff.requiredBy', { names: impact.requiredBy.map(titleNamed).join(', ') })"
        />

        <section v-if="impact.blocks.length" class="flex flex-col gap-2">
          <h3 class="font-medium text-highlighted">
            {{ t('plugins.turnOff.usedIn', impact.blocks.length) }}
          </h3>
          <ul class="flex flex-col gap-1">
            <li v-for="use in impact.blocks" :key="`${use.collection}-${use.id}`">
              <ULink :to="entryLink(use)" class="text-primary">
                {{ use.title }}
              </ULink>
              <span v-if="use.in.includes('published')" class="text-muted"> · {{ t('plugins.turnOff.live') }}</span>
            </li>
          </ul>
          <URadioGroup v-model="blocks" :items="blockOptions" :legend="t('plugins.turnOff.blocks.legend')" />
        </section>

        <section v-if="impact.items.some(item => item.count > 0)" class="flex flex-col gap-1">
          <h3 class="font-medium text-highlighted">
            {{ t('plugins.turnOff.items') }}
          </h3>
          <p v-for="item in impact.items" :key="item.collection" class="text-muted">
            {{ t('plugins.turnOff.itemCount', { label: item.label }, item.count) }}
          </p>
          <UFormField
            v-if="impact.itemPages"
            :label="t('plugins.turnOff.redirect', impact.itemPages)"
            :help="t('plugins.turnOff.redirectHelp')"
            name="redirectItemsTo"
          >
            <UInput v-model="redirectTo" placeholder="/" class="w-full font-mono" />
          </UFormField>
        </section>

        <section v-if="impact.holdsData" class="flex flex-col gap-2">
          <h3 class="font-medium text-highlighted">
            {{ t('plugins.turnOff.dataKept') }}
          </h3>
          <p class="text-muted">
            {{ t('plugins.turnOff.dataKeptHelp', rowCount) }}
          </p>
          <UButton
            :to="`/api/plugin-catalog/${name}/export`"
            external
            download
            target="_blank"
            color="neutral"
            variant="outline"
            icon="i-lucide-download"
            class="w-fit"
            :label="t('plugins.export')"
            @click="exported = true"
          />
          <UFormField :label="t('plugins.turnOff.confirm', { name, title })" name="confirm">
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
          :label="t('plugins.off.confirm')"
          :loading="busy"
          :disabled="!impact || blocked || !confirmed"
          @click="turnOff"
        />
      </div>
    </template>
  </UModal>
</template>

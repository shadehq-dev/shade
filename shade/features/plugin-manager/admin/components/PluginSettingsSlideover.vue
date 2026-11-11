<script setup lang="ts">
import type { FieldDescriptor } from '../../../entries/shared'
import type { ValidationIssue } from '../../../../kernel/common'
import type { PluginInfo } from '../../shared/plugins'

/**
 * A plugin's settings, generated from its fields with the standard field components (decision 0007).
 * Secret settings (API keys) are never shown: the field says whether one is saved; typing replaces it, "Remove"
 * clears it, leaving it empty keeps it. Labels and help may be translation keys from the plugin's admin texts.
 */
const props = defineProps<{ plugin: PluginInfo, title: string }>()
const emit = defineEmits<{ close: [], saved: [] }>()

const { t } = useI18n()
const toast = useToast()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const settings = computed(() => props.plugin.settings!)
const secretNames = computed(() => new Set(Object.keys(settings.value.secrets)))
// Translation keys and plain definition texts alike (known issue 3.3).
const toLabel = useLabel()
const translate = (text: string | undefined) => (text ? toLabel(text) : text)
const translated = (field: FieldDescriptor): FieldDescriptor => ({ ...field, label: translate(field.label) ?? field.name, help: translate(field.help) })
const plainFields = computed(() => settings.value.fields.filter(field => !secretNames.value.has(field.name)).map(translated))
/** The fields under their section's heading, in the order the sections first appear; those without one first. */
const sections = computed(() => {
  const out: { title: string | undefined, fields: FieldDescriptor[] }[] = []
  for (const field of plainFields.value) {
    const title = translate(field.section)
    const section = out.find(item => item.title === title)
    if (section) section.fields.push(field)
    else out.push({ title, fields: [field] })
  }
  return out.toSorted((a, b) => Number(a.title !== undefined) - Number(b.title !== undefined))
})
const secretFields = computed(() => settings.value.fields.filter(field => secretNames.value.has(field.name)).map(translated))

const values = ref<Record<string, unknown>>(structuredClone(toRaw(settings.value.values)))
/** Secret name → new value (typed), `null` (remove) or undefined (keep). */
const secrets = ref<Record<string, string | null | undefined>>({})
const issues = ref<ValidationIssue[]>([])
const saving = ref(false)

provideFieldContext(issues, values)

async function save() {
  saving.value = true
  issues.value = []
  try {
    const typed = Object.fromEntries(Object.entries(secrets.value).filter(([, value]) => value !== undefined && value !== ''))
    await $fetch(`/api/plugins/catalog/${props.plugin.name}/settings`, { method: 'PUT', body: { values: { ...values.value, ...typed } } })
    toast.add({ title: t('pluginManager.settings.saved'), color: 'success' })
    emit('saved')
  } catch (error) {
    const api = apiErrorOf(error)
    if (api?.issues?.length) issues.value = [...api.issues]
    toast.add({ title: t('pluginManager.settings.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <USlideover v-model:open="open" :title="t('pluginManager.settings.title', { name: title })" :ui="{ content: 'max-w-lg' }">
    <template #body>
      <form class="flex flex-col gap-4" @submit.prevent="save">
        <section
          v-for="section in sections"
          :key="section.title ?? ''"
          class="flex flex-col gap-4"
          data-testid="plugin-settings-section"
        >
          <h3 v-if="section.title" class="border-b border-default pb-1 text-sm font-semibold text-highlighted">
            {{ section.title }}
          </h3>
          <FieldRenderer
            v-for="field in section.fields"
            :key="field.name"
            :field="field"
            :model-value="values[field.name]"
            @update:model-value="values = { ...values, [field.name]: $event }"
          />
        </section>
        <UFormField
          v-for="field in secretFields"
          :key="field.name"
          :name="field.name"
          :label="field.label"
          :required="field.required"
          :help="secrets[field.name] === null ? t('pluginManager.settings.secretRemoved') : settings.secrets[field.name] ? t('pluginManager.settings.secretSaved') : field.help"
          :error="issues.find(issue => issue.path === field.name)?.message"
        >
          <div class="flex gap-2">
            <UInput
              :model-value="secrets[field.name] ?? ''"
              type="password"
              autocomplete="off"
              class="flex-1"
              :placeholder="settings.secrets[field.name] && secrets[field.name] !== null ? '••••••••' : ''"
              @update:model-value="secrets = { ...secrets, [field.name]: String($event) }"
            />
            <UButton
              v-if="settings.secrets[field.name] && secrets[field.name] !== null"
              color="neutral"
              variant="outline"
              :label="t('common.actions.remove')"
              @click="secrets = { ...secrets, [field.name]: null }"
            />
          </div>
        </UFormField>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            :label="t('common.actions.cancel')"
            @click="open = false"
          />
          <UButton type="submit" :loading="saving" :label="t('common.actions.save')" />
        </div>
      </form>
    </template>
  </USlideover>
</template>

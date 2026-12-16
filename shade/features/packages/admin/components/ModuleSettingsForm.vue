<script setup lang="ts">
import type { FieldDescriptor } from '../../../../modules/content/entries/shared'
import type { ValidationIssue } from '../../../../kernel/common'
import type { InstalledModuleInfo } from '../../shared/modules'

/**
 * A module's settings, generated from its fields with the standard field components (decision 0011), on the module's
 * settings page in the settings area (navigation rework N1).
 * Secret settings (API keys) are never shown: the field says whether one is saved; typing replaces it, "Remove"
 * clears it, leaving it empty keeps it. Labels and help may be translation keys from the module's admin texts.
 * The save sends when the settings were last saved, as loaded: a save on a form someone else saved since is refused,
 * and the form says so and offers to reload (`reload`; the page loads the module again, which makes a new form).
 */
const props = defineProps<{ plugin: InstalledModuleInfo }>()
const emit = defineEmits<{ saved: [], reload: [] }>()

const { t } = useI18n()
const toast = useToast()

const settings = computed(() => props.plugin.settings!)
const secretNames = computed(() => new Set(Object.keys(settings.value.secrets)))
// Translation keys and plain definition texts alike (known issue 3.3).
const toLabel = useLabel()
const translate = (text: string | undefined) => (text ? toLabel(text) : text)
const translated = (field: FieldDescriptor): FieldDescriptor => ({ ...field, label: translate(field.label) ?? field.name, help: translate(field.help) })
/**
 * The fields under their section's heading, in the order the sections first appear; those without one first. A secret
 * stays where it is declared, in its section, beside the settings it belongs with (a server's address and its key).
 */
const sections = computed(() => {
  const out: { title: string | undefined, fields: FieldDescriptor[] }[] = []
  for (const field of settings.value.fields.map(translated)) {
    const title = translate(field.section)
    const section = out.find(item => item.title === title)
    if (section) section.fields.push(field)
    else out.push({ title, fields: [field] })
  }
  return out.toSorted((a, b) => Number(a.title !== undefined) - Number(b.title !== undefined))
})

const values = ref<Record<string, unknown>>(structuredClone(toRaw(settings.value.values)))
/** Secret name → new value (typed), `null` (remove) or undefined (keep). */
const secrets = ref<Record<string, string | null | undefined>>({})
const issues = ref<ValidationIssue[]>([])
const saving = ref(false)
/** Someone else saved these settings since the form was loaded: saving waits for a reload. */
const changedMeanwhile = ref(false)

provideFieldContext(issues, values)

async function save() {
  if (changedMeanwhile.value) return
  saving.value = true
  issues.value = []
  try {
    const typed = Object.fromEntries(Object.entries(secrets.value).filter(([, value]) => value !== undefined && value !== ''))
    await $fetch(`/api/packages/catalog/${props.plugin.name}/settings`, { method: 'PUT', body: { values: { ...values.value, ...typed }, baseUpdatedAt: settings.value.updatedAt } })
    toast.add({ title: t('packages.settings.saved'), color: 'success' })
    emit('saved')
  } catch (error) {
    if (isChangedMeanwhile(error)) {
      changedMeanwhile.value = true
      return
    }
    const api = apiErrorOf(error)
    if (api?.issues?.length) issues.value = [...api.issues]
    toast.add({ title: t('packages.settings.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UPageCard variant="subtle" class="form-grid-wide">
    <form class="flex flex-col gap-4" data-testid="module-settings-form" @submit.prevent="save">
      <section
        v-for="section in sections"
        :key="section.title ?? ''"
        class="flex flex-col gap-4"
        data-testid="module-settings-section"
      >
        <h3 v-if="section.title" class="border-b border-default pb-1 text-sm font-semibold text-highlighted">
          {{ section.title }}
        </h3>
        <div class="form-grid">
          <template v-for="field in section.fields" :key="field.name">
            <UFormField
              v-if="secretNames.has(field.name)"
              :name="field.name"
              :label="field.label"
              :required="field.required"
              :help="secrets[field.name] === null ? t('packages.settings.secretRemoved') : settings.secrets[field.name] ? t('packages.settings.secretSaved') : field.help"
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
            <FieldRenderer
              v-else
              :class="fieldRowClass(field.kind)"
              :field="field"
              :model-value="values[field.name]"
              @update:model-value="values = { ...values, [field.name]: $event }"
            />
          </template>
        </div>
      </section>
      <ChangedMeanwhileAlert v-if="changedMeanwhile" test-id="module-settings-changed" @reload="emit('reload')" />
      <div class="flex justify-end gap-2">
        <UButton
          type="submit"
          :loading="saving"
          :disabled="changedMeanwhile"
          :label="t('common.actions.save')"
        />
      </div>
    </form>
  </UPageCard>
</template>

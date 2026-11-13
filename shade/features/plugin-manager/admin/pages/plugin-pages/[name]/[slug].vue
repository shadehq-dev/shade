<script setup lang="ts">
import type { FieldDescriptor } from '../../../../../entries/shared'
import type { ValidationIssue } from '../../../../../../kernel/common'
import type { UntrustedPluginPage } from '../../../../shared/untrusted'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'plugins.manage' })

/**
 * An admin page of an untrusted plugin (decision 0007): a form described with fields in the sandbox package, rendered with
 * the standard field components. What is saved goes to the plugin's own kv; no plugin code runs here.
 */
const route = useRoute()
const { t, locale } = useI18n()
const toast = useToast()

const path = computed(() => `/api/plugins/uploads/${String(route.params.name)}/pages/${String(route.params.slug)}`)
const { data: page, error, refresh } = await useFetch<UntrustedPluginPage>(path)
const text = (value: { en: string, nl?: string } | null | undefined) => (value ? (locale.value === 'nl' ? value.nl : undefined) ?? value.en : '')
useSeoMeta({ title: () => text(page.value?.title) })

const fields = computed(() => (page.value?.fields ?? []) as unknown as FieldDescriptor[])
// The draft, and the question before leaving with changes that are not saved (frontend plan step 5).
const { state: values, markSaved, reset } = useSettingsForm<Record<string, unknown>>(() => page.value?.values ?? {})
const issues = ref<ValidationIssue[]>([])
const saving = ref(false)
/** Someone else saved this page since it was loaded (the concurrency pass): saving waits for a reload. */
const changedMeanwhile = ref(false)
provideFieldContext(issues, values)

async function save() {
  if (changedMeanwhile.value) return
  saving.value = true
  issues.value = []
  try {
    // A copy: what is typed while the save runs is not what was sent.
    const sent = JSON.parse(JSON.stringify(values.value)) as Record<string, unknown>
    const stored = await $fetch<UntrustedPluginPage>(path.value, { method: 'PUT', body: { values: sent, baseUpdatedAt: page.value?.updatedAt } })
    markSaved(sent)
    page.value = stored
    toast.add({ title: t('pluginManager.untrusted.page.saved'), color: 'success' })
  } catch (error) {
    if (isChangedMeanwhile(error)) {
      changedMeanwhile.value = true
      return
    }
    const api = apiErrorOf(error)
    if (api?.issues?.length) issues.value = [...api.issues]
    toast.add({ title: t('pluginManager.untrusted.page.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

/** Loads what was saved meanwhile; what was typed here goes. */
async function reload() {
  await refresh()
  await nextTick()
  reset()
  changedMeanwhile.value = false
}
</script>

<template>
  <UDashboardPanel id="plugin-page">
    <template #header>
      <UDashboardNavbar :title="text(page?.title)">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <!-- A page that could not be loaded says so instead of staying blank. -->
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <form
        v-else-if="page"
        class="mx-auto flex w-full max-w-2xl flex-col gap-4"
        data-testid="plugin-page"
        @submit.prevent="save"
      >
        <p v-if="page.description" class="text-sm">
          {{ text(page.description) }}
        </p>
        <p class="text-xs text-muted">
          {{ t('pluginManager.untrusted.page.note', { plugin: page.plugin }) }}
        </p>
        <FieldRenderer
          v-for="field in fields"
          :key="field.name"
          :field="field"
          :model-value="values[field.name]"
          @update:model-value="values = { ...values, [field.name]: $event }"
        />
        <ChangedMeanwhileAlert v-if="changedMeanwhile" test-id="plugin-page-changed" @reload="reload" />
        <UButton
          type="submit"
          class="self-start"
          :label="t('pluginManager.untrusted.page.save')"
          :loading="saving"
          :disabled="changedMeanwhile"
        />
      </form>
    </template>
  </UDashboardPanel>
</template>

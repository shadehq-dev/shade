<script setup lang="ts">
import type { CollectionConfig } from '../../shared'
import type { EntryImportView, ImportCheck, ImportIssue } from '../../shared/import'

/**
 * Importing entries into one collection (decision 0005 point 15): choose a CSV or JSON file and the language of its
 * rows, check it (the dry run: POST /api/collections/:slug/imports/check, nothing written), see per row a new draft, an
 * update of which entry, or what is wrong, then Import (POST …/imports), optionally skipping the rows with errors. The
 * import runs on the worker; its result screen follows it.
 */
const props = defineProps<{ collection: Pick<CollectionConfig, 'slug' | 'labels'> }>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const toast = useToast()
const { languages, codes, load, nameOf } = useLanguages()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})
onMounted(() => void load().catch(() => {}))

const file = ref<File | null>(null)
const language = ref<string | undefined>(undefined)
const languageItems = computed(() => codes.value.map(code => ({ value: code, label: nameOf(code) })))
const check = ref<ImportCheck | null>(null)
const skipErrors = ref(false)
const busy = ref<'check' | 'start' | null>(null)

function chosen(event: Event) {
  file.value = (event.target as HTMLInputElement).files?.[0] ?? null
  check.value = null
}
watch(language, () => {
  check.value = null
})

/** The form the API takes: the file, the chosen language, and for a run whether to skip the rows with errors. */
function formOf(run: boolean): FormData {
  const form = new FormData()
  form.append('file', file.value!)
  if (language.value && language.value !== languages.value?.default) form.append('locale', language.value)
  if (run && skipErrors.value) form.append('skipErrors', 'true')
  return form
}

async function checkFile() {
  if (!file.value) return
  busy.value = 'check'
  try {
    check.value = await $fetch<ImportCheck>(`/api/collections/${props.collection.slug}/imports/check`, { method: 'POST', body: formOf(false) })
    skipErrors.value = false
  } catch (error) {
    check.value = null
    toast.add({ title: t('entries.import.checkFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = null
  }
}

const canStart = computed(() => !!check.value && check.value.totals.create + check.value.totals.update > 0 && (!check.value.totals.error || skipErrors.value))

async function start() {
  busy.value = 'start'
  try {
    const started = await $fetch<EntryImportView>(`/api/collections/${props.collection.slug}/imports`, { method: 'POST', body: formOf(true) })
    open.value = false
    await navigateTo(`/collections/${props.collection.slug}/imports/${started.id}`)
  } catch (error) {
    toast.add({ title: t('entries.import.startFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = null
  }
}

const issueText = (issue: ImportIssue) => {
  const message = keyedServerMessage(issue.message, issue)
  return issue.field ? `${issue.field}: ${message}` : message
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="t('entries.import.title', { items: collection.labels.plural })"
    :description="t('entries.import.intro')"
    :dismissible="!busy"
    :close="!busy"
    :ui="{ content: 'sm:max-w-3xl' }"
  >
    <template #body>
      <div class="flex flex-col gap-4 text-sm" data-testid="entry-import">
        <div class="flex flex-wrap items-end gap-3">
          <div class="flex min-w-64 flex-1 flex-col gap-1">
            <label for="entry-import-file" class="font-medium text-default">{{ t('entries.import.file') }}</label>
            <input
              id="entry-import-file"
              type="file"
              accept=".csv,.json,text/csv,application/json"
              aria-describedby="entry-import-file-help"
              class="block w-full text-sm file:me-3 file:rounded-full file:border-0 file:bg-elevated file:px-3 file:py-1.5 file:text-default"
              data-testid="entry-import-file"
              @change="chosen"
            >
            <p id="entry-import-file-help" class="text-muted">
              {{ t('entries.import.fileHelp') }}
            </p>
          </div>
          <UFormField
            v-if="languageItems.length > 1"
            :label="t('entries.import.language')"
            :help="t('entries.import.languageHelp')"
            name="language"
          >
            <USelect
              :model-value="language ?? languages?.default"
              :items="languageItems"
              value-key="value"
              class="min-w-40"
              data-testid="entry-import-language"
              @update:model-value="language = $event as string"
            />
          </UFormField>
        </div>
        <div>
          <UButton
            :label="busy === 'check' ? t('entries.import.checking') : t('entries.import.check')"
            icon="i-lucide-list-checks"
            color="neutral"
            variant="outline"
            :loading="busy === 'check'"
            :disabled="!file || !!busy"
            @click="checkFile"
          />
        </div>

        <template v-if="check">
          <p role="status" class="font-medium text-highlighted" data-testid="entry-import-summary">
            {{ t('entries.import.summary', check.totals) }}
          </p>
          <UAlert
            v-if="check.ignoredColumns.length"
            color="warning"
            variant="subtle"
            icon="i-lucide-columns-3"
            :title="t('entries.import.ignored')"
            :description="check.ignoredColumns.map(item => item.reason === 'unknown' ? t('entries.import.ignoredUnknown', { column: item.column }) : t('entries.import.ignoredNested', { column: item.column })).join(', ')"
            data-testid="entry-import-ignored"
          />
          <div class="max-h-80 overflow-auto rounded-xl border border-default">
            <table class="w-full text-start text-sm" data-testid="entry-import-rows">
              <caption class="sr-only">
                {{ t('entries.import.rows') }}
              </caption>
              <thead class="sticky top-0 bg-elevated">
                <tr>
                  <th scope="col" class="px-3 py-2 text-start font-medium">
                    {{ t('entries.import.columns.row') }}
                  </th>
                  <th scope="col" class="px-3 py-2 text-start font-medium">
                    {{ t('entries.import.columns.result') }}
                  </th>
                  <th scope="col" class="px-3 py-2 text-start font-medium">
                    {{ t('entries.import.columns.details') }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in check.rows" :key="row.row" class="border-t border-default align-top">
                  <th scope="row" class="px-3 py-2 text-start font-normal tabular-nums">
                    {{ row.row }}
                  </th>
                  <td class="px-3 py-2">
                    <UBadge
                      :label="t(`entries.import.${row.action}`)"
                      :icon="row.action === 'error' ? 'i-lucide-circle-x' : row.action === 'update' ? 'i-lucide-pencil' : 'i-lucide-plus'"
                      color="neutral"
                      variant="subtle"
                      size="sm"
                    />
                  </td>
                  <td class="px-3 py-2">
                    <ul v-if="row.action === 'error'" class="flex flex-col gap-0.5 text-error">
                      <li v-for="(issue, index) in row.issues" :key="index">
                        {{ issueText(issue) }}
                      </li>
                    </ul>
                    <template v-else-if="row.action === 'update'">
                      <NuxtLink :to="`/collections/${collection.slug}/${row.entry.id}`" target="_blank" class="text-highlighted hover:underline">
                        {{ t('entries.import.updates', { title: row.entry.title ?? t('entries.import.untitled') }) }}
                      </NuxtLink>
                    </template>
                    <template v-else>
                      {{ row.title ?? t('entries.import.untitled') }}
                    </template>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <UCheckbox
            v-if="check.totals.error"
            v-model="skipErrors"
            :label="t('entries.import.skipErrors')"
            :description="t('entries.import.skipHelp')"
            data-testid="entry-import-skip"
          />
        </template>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          :label="t('common.actions.cancel')"
          color="neutral"
          variant="ghost"
          :disabled="!!busy"
          @click="open = false"
        />
        <UButton
          :label="busy === 'start' ? t('entries.import.starting') : t('entries.import.start')"
          icon="i-lucide-upload"
          :loading="busy === 'start'"
          :disabled="!canStart || !!busy"
          data-testid="entry-import-start"
          @click="start"
        />
      </div>
    </template>
  </UModal>
</template>

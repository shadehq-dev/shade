<script setup lang="ts">
import type { EntryImportView, ImportIssue } from '../../../../../shared/import'

/**
 * An import's result (decision 0005 point 15): how far the worker got, what it created, updated or left alone, and the
 * rows it skipped or could not save, with why and as a CSV to correct and import again. Looks again every 2 seconds
 * while it runs. GET /api/collections/:slug/imports/:id; only for whoever started it, and admins.
 */
const { t } = useI18n()
const route = useRoute()
const { bySlug } = useCollections()

const collection = computed(() => bySlug.get(String(route.params.slug)))
if (!collection.value) throw createError({ statusCode: 404, statusMessage: t('entries.errors.unknownCollection'), fatal: true })
const slug = computed(() => collection.value!.slug)
const url = computed(() => `/api/collections/${slug.value}/imports/${String(route.params.id)}`)

const { data, error, refresh } = await useFetch<EntryImportView>(url)
useSeoMeta({ title: () => data.value ? t('entries.import.result.title', { file: data.value.fileName }) : t('entries.import.action') })

let looking: ReturnType<typeof setInterval> | undefined
watch(() => data.value?.status === 'running', (running) => {
  clearInterval(looking)
  if (running) looking = setInterval(() => void refresh(), 2000)
}, { immediate: true })
onBeforeUnmount(() => clearInterval(looking))

const counts = computed(() => data.value
  ? [
      { key: 'created', label: t('entries.import.result.created'), value: data.value.created },
      { key: 'updated', label: t('entries.import.result.updated'), value: data.value.updated },
      { key: 'unchanged', label: t('entries.import.result.unchanged'), value: data.value.unchanged },
      { key: 'skipped', label: t('entries.import.result.skipped'), value: data.value.skipped },
      { key: 'failed', label: t('entries.import.result.failedRows'), value: data.value.failed }
    ]
  : [])

const issueText = (issue: ImportIssue) => {
  const message = keyedServerMessage(issue.message, issue)
  return issue.field ? `${issue.field}: ${message}` : message
}
</script>

<template>
  <UDashboardPanel :id="`import-${String(route.params.id)}`">
    <template #header>
      <UDashboardNavbar :title="data ? t('entries.import.result.title', { file: data.fileName }) : t('entries.import.action')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            :label="t('entries.import.result.back', { items: collection?.labels.plural })"
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="outline"
            :to="`/collections/${slug}`"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <div v-else-if="data" class="flex max-w-3xl flex-col gap-6 text-sm" data-testid="entry-import-result">
        <section class="flex flex-col gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <UBadge
              :label="data.status === 'running' ? t('entries.import.result.running', { done: data.done, total: data.total }) : data.status === 'done' ? t('entries.import.result.done') : t('entries.import.result.failed')"
              :icon="data.status === 'running' ? 'i-lucide-loader' : data.status === 'done' ? 'i-lucide-circle-check' : 'i-lucide-circle-x'"
              color="neutral"
              variant="subtle"
              data-testid="entry-import-status"
            />
            <span v-if="data.createdBy" class="text-muted">{{ t('entries.import.result.startedBy', { name: data.createdBy.name }) }}</span>
          </div>
          <UProgress
            :model-value="data.done"
            :max="Math.max(data.total, 1)"
            size="sm"
            :color="data.status === 'failed' ? 'error' : data.status === 'done' ? 'success' : 'info'"
            :get-value-label="() => t('entries.import.result.progress')"
          />
          <p role="status" class="text-muted" data-testid="entry-import-progress">
            {{ t('entries.import.result.running', { done: data.done, total: data.total }) }}
          </p>
          <UAlert
            v-if="data.error"
            color="error"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            :description="data.error"
          />
        </section>

        <dl class="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-5" data-testid="entry-import-counts">
          <div v-for="count in counts" :key="count.key" class="flex flex-col">
            <dt class="text-muted">
              {{ count.label }}
            </dt>
            <dd class="text-lg font-semibold tabular-nums text-highlighted" :data-testid="`entry-import-${count.key}`">
              {{ count.value }}
            </dd>
          </div>
        </dl>

        <section class="flex flex-col gap-3">
          <h2 class="font-medium text-highlighted">
            {{ t('entries.import.result.problems') }}
          </h2>
          <p v-if="!data.problems.length" class="text-muted">
            {{ t('entries.import.result.noProblems') }}
          </p>
          <template v-else>
            <div>
              <UButton
                :label="t('entries.import.result.download')"
                icon="i-lucide-download"
                color="neutral"
                variant="outline"
                :href="`${url}/problems.csv`"
                download
                external
                data-testid="entry-import-download"
              />
            </div>
            <div class="overflow-auto rounded-xl border border-default">
              <table class="w-full text-sm" data-testid="entry-import-problems">
                <caption class="sr-only">
                  {{ t('entries.import.result.problems') }}
                </caption>
                <thead class="bg-elevated">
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
                  <tr v-for="problem in data.problems" :key="problem.row" class="border-t border-default align-top">
                    <th scope="row" class="px-3 py-2 text-start font-normal tabular-nums">
                      {{ problem.row }}
                    </th>
                    <td class="px-3 py-2">
                      {{ problem.outcome === 'skipped' ? t('entries.import.result.skippedRow') : t('entries.import.result.failedRow') }}
                    </td>
                    <td class="px-3 py-2">
                      <ul class="flex flex-col gap-0.5">
                        <li v-for="(issue, index) in problem.issues" :key="index">
                          {{ issueText(issue) }}
                        </li>
                      </ul>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </template>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>

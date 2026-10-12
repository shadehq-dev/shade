<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Paginated } from '../../../../platform/common'
import type { FormSubmission } from '../../shared/forms'

/**
 * What visitors sent through the forms of the form builder (decision 0012): pick a form, read its submissions
 * (newest first, one column per field), download them as CSV, or delete one when someone asks.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
const route = useRoute()
const router = useRouter()
useSeoMeta({ title: () => t('forms.submissions.title') })

const { data: forms } = await useFetch<Paginated<{ id: string, data: { title?: string } }>>('/api/collections/forms', {
  query: { perPage: 100 },
  default: () => ({ items: [], total: 0, page: 1, perPage: 100 })
})
const formId = computed({
  get: () => String(route.query.form ?? '') || forms.value.items[0]?.id || '',
  set: id => router.replace({ query: { form: id } })
})
const page = ref(1)
watch(formId, () => {
  page.value = 1
})
const { data: submissions, refresh } = await useFetch<Paginated<FormSubmission>>(() => `/api/forms/${formId.value}/submissions`, {
  query: { page, perPage: 25 },
  immediate: !!formId.value,
  watch: [formId],
  default: () => ({ items: [], total: 0, page: 1, perPage: 25 })
})

const items = computed(() => forms.value.items.map(form => ({ label: form.data.title || t('forms.submissions.untitled'), value: form.id })))

/** One column per field label, in the order of the newest submission. */
const fieldColumns = computed(() => {
  const seen = new Set<string>()
  for (const submission of submissions.value.items) for (const answer of submission.answers) seen.add(answer.label)
  return [...seen]
})

async function remove(submission: FormSubmission) {
  const ok = await confirm({ title: t('forms.submissions.delete.title'), description: t('forms.submissions.delete.description'), confirmLabel: t('forms.submissions.delete.confirm'), danger: true })
  if (!ok) return
  try {
    await $fetch(`/api/forms/${formId.value}/submissions/${submission.id}`, { method: 'DELETE' })
    toast.add({ title: t('forms.submissions.delete.done'), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('forms.submissions.delete.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const UButton = resolveComponent('UButton')
const columns = computed<TableColumn<FormSubmission>[]>(() => [
  { accessorKey: 'createdAt', header: t('forms.submissions.sent'), cell: ({ row }) => new Date(row.original.createdAt).toLocaleString() },
  ...fieldColumns.value.map((label, index): TableColumn<FormSubmission> => ({
    id: `field-${index}`,
    header: label,
    cell: ({ row }) => row.original.answers.find(answer => answer.label === label)?.value ?? ''
  })),
  ...(submissions.value.items.some(submission => submission.consent)
    ? [{
        id: 'consent',
        header: t('forms.submissions.consent'),
        cell: ({ row }: { row: { original: FormSubmission } }) => row.original.consent ? `${row.original.consent.text} (${new Date(row.original.consent.at).toLocaleString()})` : ''
      }]
    : []),
  {
    id: 'actions',
    header: '',
    cell: ({ row }) => can('collections.forms.delete')
      ? h(UButton, { 'icon': 'i-lucide-trash-2', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': t('forms.submissions.delete.label'), 'onClick': () => remove(row.original) })
      : null
  }
])
</script>

<template>
  <UDashboardPanel id="form-submissions">
    <template #header>
      <UDashboardNavbar :title="t('forms.submissions.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="formId && submissions.total"
            :label="t('forms.submissions.download')"
            icon="i-lucide-download"
            color="neutral"
            variant="outline"
            :to="`/api/forms/${formId}/submissions.csv`"
            external
          />
        </template>
      </UDashboardNavbar>
      <UDashboardToolbar>
        <USelect
          v-model="formId"
          :items="items"
          value-key="value"
          :placeholder="t('forms.submissions.chooseForm')"
          :aria-label="t('forms.submissions.form')"
          class="w-64"
        />
      </UDashboardToolbar>
    </template>

    <template #body>
      <UEmpty v-if="!items.length" icon="i-lucide-clipboard-list" :description="t('forms.submissions.noForms')" />
      <template v-else>
        <UTable :data="submissions.items" :columns="columns" :empty="t('forms.submissions.empty')" />
        <UPagination
          v-if="submissions.total > submissions.perPage"
          v-model:page="page"
          :items-per-page="submissions.perPage"
          :total="submissions.total"
        />
      </template>
    </template>
  </UDashboardPanel>
</template>

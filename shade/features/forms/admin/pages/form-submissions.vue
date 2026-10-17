<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Paginated } from '../../../../platform/common'
import type { FormSubmission, SubmissionForm } from '../../shared/forms'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'collections.forms.read' })

/**
 * What visitors sent through the forms of the form builder (decision 0012): pick a form, read its submissions
 * (newest first, one column per field), download them as CSV, or delete one when someone asks.
 * It is also the inbox (decision 0025, since the contact form plugin merged into forms): new submissions are marked,
 * can be shown alone, marked read or unread, and answered by email (the first answer that is an address).
 * The selector lists every form, and deleted forms that still have submissions (decision 8): those can be read,
 * downloaded and deleted all at once.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
const route = useRoute()
const router = useRouter()
useSeoMeta({ title: () => t('forms.submissions.title') })

const { data: forms, refresh: refreshForms } = await useFetch<SubmissionForm[]>('/api/forms/submission-forms', { default: () => [] })
const formId = computed({
  get: () => String(route.query.form ?? '') || forms.value[0]?.id || '',
  set: id => router.replace({ query: { form: id } })
})
const page = ref(1)
const unreadOnly = ref(false)
watch([formId, unreadOnly], () => {
  page.value = 1
})
const { data: submissions, error, refresh } = await useFetch<Paginated<FormSubmission>>(() => `/api/forms/${formId.value}/submissions`, {
  query: { page, perPage: 20, unreadOnly },
  immediate: !!formId.value,
  watch: [formId],
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})

const items = computed(() => forms.value.map(form => ({
  label: form.deleted ? t('forms.submissions.deletedForm', { count: form.total }) : `${form.title || t('forms.submissions.untitled')}${form.unread ? ` (${form.unread})` : ''}`,
  value: form.id
})))
const current = computed(() => forms.value.find(form => form.id === formId.value))

/** Deletes every submission of the chosen form (a deleted form's, typically). */
async function removeAll() {
  const ok = await confirm({
    title: t('forms.submissions.deleteAll.title', { count: submissions.value.total }),
    description: t('forms.submissions.deleteAll.description'),
    confirmLabel: t('forms.submissions.deleteAll.confirm'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/forms/${formId.value}/submissions`, { method: 'DELETE' })
    toast.add({ title: t('forms.submissions.deleteAll.done'), color: 'success' })
    await Promise.all([refresh(), refreshForms()])
    if (current.value?.deleted || !current.value) await router.replace({ query: {} })
  } catch (error) {
    toast.add({ title: t('forms.submissions.delete.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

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

/** Marks a submission read or unread. */
async function mark(submission: FormSubmission, read: boolean) {
  try {
    await $fetch(`/api/forms/${formId.value}/submissions/${submission.id}/read`, { method: 'PUT', body: { read } })
    await refresh()
  } catch (error) {
    toast.add({ title: t('forms.submissions.markFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** A reply by email: to the first answer that is an address, about the form. */
function replyTo(submission: FormSubmission): string | null {
  const address = submission.answers.find(answer => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answer.value))?.value
  if (!address) return null
  const title = items.value.find(item => item.value === formId.value)?.label ?? ''
  return `mailto:${encodeURIComponent(address)}?subject=${encodeURIComponent(`Re: ${title}`)}`
}

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const columns = computed<TableColumn<FormSubmission>[]>(() => [
  {
    id: 'read',
    header: t('forms.submissions.status'),
    cell: ({ row }) => row.original.read ? '' : h(UBadge, { variant: 'subtle', color: 'primary' }, () => t('forms.submissions.new'))
  },
  { accessorKey: 'createdAt', header: t('forms.submissions.sent'), cell: ({ row }) => new Date(row.original.createdAt).toLocaleString() },
  { id: 'page', header: t('forms.submissions.sentFrom'), cell: ({ row }) => row.original.pageTitle ?? '' },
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
    cell: ({ row }) => h('div', { class: 'flex justify-end gap-1' }, [
      replyTo(row.original)
        ? h(UButton, { 'icon': 'i-lucide-reply', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': t('forms.submissions.reply'), 'to': replyTo(row.original)!, 'external': true, 'onClick': () => void (row.original.read || mark(row.original, true)) })
        : null,
      h(UButton, { 'icon': row.original.read ? 'i-lucide-mail' : 'i-lucide-mail-open', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': row.original.read ? t('forms.submissions.markUnread') : t('forms.submissions.markRead'), 'onClick': () => mark(row.original, !row.original.read) }),
      can('collections.forms.delete')
        ? h(UButton, { 'icon': 'i-lucide-trash-2', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': t('forms.submissions.delete.label'), 'onClick': () => remove(row.original) })
        : null
    ])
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
            v-if="formId && submissions.total && can('collections.forms.delete')"
            :label="t('forms.submissions.deleteAll.label')"
            icon="i-lucide-trash-2"
            color="error"
            variant="outline"
            @click="removeAll"
          />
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
          class="w-full sm:w-64"
        />
        <USwitch v-model="unreadOnly" :label="t('forms.submissions.unreadOnly')" />
      </UDashboardToolbar>
    </template>

    <template #body>
      <ListEmpty v-if="!items.length" icon="i-lucide-clipboard-list" :description="t('forms.submissions.noForms')" />
      <ListError v-else-if="error" :error="error" @retry="refresh()" />
      <template v-else>
        <UTable :data="submissions.items" :columns="columns">
          <template #empty>
            <ListEmpty icon="i-lucide-inbox" :title="t('forms.submissions.empty')" />
          </template>
        </UTable>
        <ListPager v-model:page="page" :total="submissions.total" :per-page="submissions.perPage" />
      </template>
    </template>
  </UDashboardPanel>
</template>

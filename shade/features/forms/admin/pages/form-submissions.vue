<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Paginated } from '../../../../kernel/common'
import type { FormPlugins, FormSubmission, SubmissionForm } from '../../shared/forms'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'collections.forms.read' })

/**
 * What visitors sent through the forms of the form builder (decision 0010): pick a form, read its submissions
 * (newest first, one column per field), download them as CSV, or delete one when someone asks.
 * It is also the inbox (decision 0010, since the contact form plugin merged into forms): new submissions are marked,
 * can be shown alone, marked read or unread, and answered by email (the first answer that is an address).
 * The selector lists every form, and deleted forms that still have submissions (decision 8): those can be read,
 * downloaded and deleted all at once.
 * Plugins that can receive submissions are connected to a form here, and disconnected (decision 0010): connecting is
 * the consent per form, and only admins (`plugins.manage`) do it. Each submission shows what its plugins were sent,
 * and an admin can send one that failed again; editors see where the submissions go and change nothing about it.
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

/** The plugins connected to the chosen form, and those that could be (decision 0010). */
const { data: formPlugins, refresh: refreshPlugins } = await useFetch<FormPlugins>(() => `/api/forms/${formId.value}/plugins`, {
  immediate: !!formId.value && !current.value?.deleted,
  watch: [formId],
  default: () => ({ connected: [], available: [] })
})
// A deleted form has no plugins (its address answers 404): nothing to show or send again.
const connectedPlugins = computed(() => current.value && !current.value.deleted ? formPlugins.value?.connected ?? [] : [])
const availablePlugins = computed(() => current.value && !current.value.deleted ? formPlugins.value?.available ?? [] : [])
// Connecting, disconnecting and sending again are for admins (decision 0010): editors see where submissions go.
const managesPlugins = computed(() => can('plugins.manage'))
const showPlugins = computed(() => connectedPlugins.value.length > 0 || (availablePlugins.value.length > 0 && managesPlugins.value))
const pluginToConnect = ref<string | undefined>()
const connectedNames = computed(() => new Set(connectedPlugins.value.map(connection => connection.plugin)))

async function connect() {
  const plugin = pluginToConnect.value
  if (!plugin) return
  try {
    await $fetch(`/api/forms/${formId.value}/plugins`, { method: 'POST', body: { plugin } })
    toast.add({ title: t('forms.submissions.plugins.connected', { plugin }), color: 'success' })
    pluginToConnect.value = undefined
    await refreshPlugins()
  } catch (error) {
    toast.add({ title: t('forms.submissions.plugins.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function disconnect(plugin: string) {
  try {
    await $fetch(`/api/forms/${formId.value}/plugins/${encodeURIComponent(plugin)}`, { method: 'DELETE' })
    toast.add({ title: t('forms.submissions.plugins.disconnected', { plugin }), color: 'success' })
    await refreshPlugins()
  } catch (error) {
    toast.add({ title: t('forms.submissions.plugins.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** How a delivery went, in a word. */
function deliveryWord(status: FormSubmission['deliveries'][number]['status']): string {
  if (status === 'delivered') return t('forms.submissions.plugins.delivered')
  if (status === 'queued') return t('forms.submissions.plugins.queued')
  return status === 'sending' ? t('forms.submissions.plugins.sending') : t('forms.submissions.plugins.notDelivered')
}

/** Sends a submission to a plugin again, after it failed. */
async function resend(submission: FormSubmission, plugin: string) {
  try {
    const { delivered } = await $fetch<{ delivered: boolean }>(`/api/forms/${formId.value}/submissions/${submission.id}/resend`, { method: 'POST', body: { plugin } })
    toast.add(delivered
      ? { title: t('forms.submissions.plugins.resent', { plugin }), color: 'success' }
      : { title: t('forms.submissions.plugins.resendFailed', { plugin }), color: 'error' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('forms.submissions.plugins.resendFailed', { plugin }), description: apiErrorMessage(error), color: 'error' })
  }
}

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
const RelativeTime = resolveComponent('RelativeTime')
const unreadBadge = (submission: FormSubmission) => submission.read ? null : h(UBadge, { variant: 'subtle', color: 'primary' }, () => t('forms.submissions.new'))
const answerOf = (submission: FormSubmission, label: string) => submission.answers.find(answer => answer.label === label)?.value ?? ''
const consentOf = (submission: FormSubmission) => submission.consent ? `${submission.consent.text} (${formatDate(submission.consent.at)})` : ''
/** What a submission's plugins were sent, and Send again for one that failed. */
const deliveries = (submission: FormSubmission) => h('div', { class: 'flex flex-col items-start gap-1' }, submission.deliveries.map(delivery => h('div', { 'class': 'flex items-center gap-1', 'data-testid': `delivery-${delivery.plugin}` }, [
  // Not delivered as an outline: the error colour on its own subtle tint is below 4.5:1 (WCAG 1.4.3).
  h(UBadge, { variant: delivery.status === 'failed' ? 'outline' : 'subtle', color: { delivered: 'success', failed: 'error', sending: 'neutral', queued: 'neutral' }[delivery.status] }, () => `${delivery.plugin}: ${deliveryWord(delivery.status)}`),
  delivery.status === 'failed' && managesPlugins.value && connectedNames.value.has(delivery.plugin)
    ? h(UButton, { icon: 'i-lucide-send', color: 'neutral', variant: 'ghost', size: 'xs', label: t('forms.submissions.plugins.resend', { plugin: delivery.plugin }), onClick: () => resend(submission, delivery.plugin) })
    : null
])))
/**
 * On a phone one column holds the whole submission (there is no details view to hide answers in): new or not, when
 * and where it was sent, every answer under its label, the consent and what its plugins were sent. From `sm` up, a
 * column each.
 */
const phoneSubmission = (submission: FormSubmission) => h('div', { class: 'flex flex-col gap-1 whitespace-normal' }, [
  h('div', { class: 'flex flex-wrap items-center gap-x-2 text-xs text-muted' }, [unreadBadge(submission), h(RelativeTime, { value: submission.createdAt }), submission.pageTitle ?? null]),
  h('dl', { class: 'grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5' }, fieldColumns.value.filter(label => answerOf(submission, label)).flatMap(label => [
    h('dt', { class: 'text-muted' }, label),
    h('dd', { class: 'break-words' }, answerOf(submission, label))
  ])),
  submission.consent ? h('p', { class: 'text-xs text-muted' }, consentOf(submission)) : null,
  submission.deliveries.length ? deliveries(submission) : null
])
/** A column each from `sm` up. */
const wideColumns = computed<TableColumn<FormSubmission>[]>(() => [
  { id: 'read', header: t('forms.submissions.status'), cell: ({ row }) => unreadBadge(row.original) ?? '' },
  { accessorKey: 'createdAt', header: t('forms.submissions.sent'), cell: ({ row }) => h(RelativeTime, { value: row.original.createdAt }) },
  { id: 'page', header: t('forms.submissions.sentFrom'), cell: ({ row }) => row.original.pageTitle ?? '' },
  ...fieldColumns.value.map((label, index): TableColumn<FormSubmission> => ({
    id: `field-${index}`,
    header: label,
    cell: ({ row }) => answerOf(row.original, label)
  })),
  ...(submissions.value.items.some(submission => submission.deliveries.length)
    ? [{
        id: 'plugins',
        header: t('forms.submissions.plugins.column'),
        cell: ({ row }: { row: { original: FormSubmission } }) => deliveries(row.original)
      }]
    : []),
  ...(submissions.value.items.some(submission => submission.consent)
    ? [{
        id: 'consent',
        header: t('forms.submissions.consent'),
        cell: ({ row }: { row: { original: FormSubmission } }) => consentOf(row.original)
      }]
    : [])
])
const columns = computed<TableColumn<FormSubmission>[]>(() => [
  ...(usePhone().value ? [{ id: 'submission', header: t('forms.submissions.submission'), cell: ({ row }: { row: { original: FormSubmission } }) => phoneSubmission(row.original) }] : wideColumns.value),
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
      <UCard v-if="showPlugins" data-testid="form-plugins">
        <p class="font-medium text-highlighted">
          {{ t('forms.submissions.plugins.title') }}
        </p>
        <p class="mt-1 text-sm text-muted">
          {{ t('forms.submissions.plugins.help') }}
        </p>
        <ul v-if="connectedPlugins.length" class="mt-3 flex flex-col gap-2">
          <li
            v-for="connection in connectedPlugins"
            :key="connection.plugin"
            class="flex items-center gap-2"
            :data-testid="`form-plugin-${connection.plugin}`"
          >
            <code class="rounded bg-elevated px-1 text-sm">{{ connection.plugin }}</code>
            <UBadge
              v-if="!connection.on"
              color="warning"
              variant="subtle"
              :label="t('forms.submissions.plugins.off')"
            />
            <UButton
              v-if="managesPlugins"
              :label="t('forms.submissions.plugins.disconnect')"
              :aria-label="t('forms.submissions.plugins.disconnectLabel', { plugin: connection.plugin })"
              color="neutral"
              variant="ghost"
              size="sm"
              icon="i-lucide-unplug"
              @click="disconnect(connection.plugin)"
            />
          </li>
        </ul>
        <p v-else class="mt-3 text-sm text-muted">
          {{ t('forms.submissions.plugins.none') }}
        </p>
        <p v-if="!managesPlugins" class="mt-3 text-sm text-muted">
          {{ t('forms.submissions.plugins.adminsOnly') }}
        </p>
        <div v-else-if="availablePlugins.length" class="mt-3 flex flex-wrap items-center gap-2">
          <USelect
            v-model="pluginToConnect"
            :items="availablePlugins"
            :placeholder="t('forms.submissions.plugins.choose')"
            :aria-label="t('forms.submissions.plugins.choose')"
            class="w-full sm:w-64"
          />
          <UButton
            :label="t('forms.submissions.plugins.connect')"
            icon="i-lucide-plug"
            :disabled="!pluginToConnect"
            @click="connect"
          />
        </div>
      </UCard>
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

<script setup lang="ts">
import type { FormSubmitEvent, TableColumn } from '@nuxt/ui'
import { CreateRedirectInput, type Redirect } from '../../shared/redirects'
import type { Paginated } from '../../../../platform/common'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'redirects.read' })

/**
 * The site's redirects (decision 0012): old paths that send visitors elsewhere. Renamed pages add theirs when
 * published; editors add, edit and remove others here. Editing saves the same From path again, which replaces it.
 * A target without a published page is flagged, not removed. Changes rebuild the site.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
useSeoMeta({ title: () => t('redirects.title') })

const UButton = resolveComponent('UButton')
const UBadge = resolveComponent('UBadge')
const UTooltip = resolveComponent('UTooltip')

const search = ref('')
const page = ref(1)
watch(search, () => {
  page.value = 1
})
const { data, error, refresh } = await useFetch<Paginated<Redirect>>('/api/redirects', {
  query: { search, page, perPage: 50 },
  default: () => ({ items: [], total: 0, page: 1, perPage: 50 })
})

const createOpen = ref(false)
/** The redirect being edited (its From path stays), or null for a new one. */
const editing = ref<Redirect | null>(null)
const state = reactive<{ from?: string, to?: string, status: 301 | 302, note?: string }>({ status: 301 })

function openNew() {
  editing.value = null
  Object.assign(state, { from: undefined, to: undefined, status: 301, note: undefined })
  createOpen.value = true
}

function openEdit(redirect: Redirect) {
  editing.value = redirect
  Object.assign(state, { from: redirect.from, to: redirect.to, status: redirect.status, note: redirect.note ?? undefined })
  createOpen.value = true
}
const statuses = computed(() => [
  { label: t('redirects.status.301'), value: 301 },
  { label: t('redirects.status.302'), value: 302 }
])

async function onCreate(event: FormSubmitEvent<CreateRedirectInput>) {
  try {
    await $fetch('/api/redirects', { method: 'POST', body: event.data })
    createOpen.value = false
    Object.assign(state, { from: undefined, to: undefined, status: 301, note: undefined })
    toast.add({ title: t('redirects.saved'), description: t('redirects.siteWillRebuild'), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('redirects.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function remove(redirect: Redirect) {
  const ok = await confirm({ title: t('redirects.removeTitle', { from: redirect.from }), description: t('redirects.removeDescription'), confirmLabel: t('common.actions.remove'), danger: true })
  if (!ok) return
  try {
    await $fetch(`/api/redirects/${redirect.id}`, { method: 'DELETE' })
    await refresh()
    toast.add({ title: t('redirects.removed', { from: redirect.from }), description: t('redirects.siteWillRebuild'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('redirects.removeFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const columns = computed<TableColumn<Redirect>[]>(() => [
  { accessorKey: 'from', header: t('redirects.columns.from'), cell: ({ row }) => h('code', row.original.from) },
  {
    accessorKey: 'to',
    header: t('redirects.columns.to'),
    cell: ({ row }) => h('div', { class: 'flex items-center gap-2' }, [
      h('code', row.original.to),
      row.original.targetOffline
        ? h(UTooltip, { text: t('redirects.offlineHelp') }, () => h(UBadge, { color: 'warning', variant: 'subtle', icon: 'i-lucide-triangle-alert' }, () => t('redirects.offline')))
        : null
    ])
  },
  { accessorKey: 'status', header: t('redirects.columns.status'), cell: ({ row }) => h(UBadge, { variant: 'subtle', color: 'neutral' }, () => t(`redirects.status.${row.original.status}`)) },
  { accessorKey: 'source', header: t('redirects.columns.source'), cell: ({ row }) => t(`redirects.source.${row.original.source}`) },
  { accessorKey: 'note', header: t('redirects.columns.note'), cell: ({ row }) => h('span', { class: 'text-muted' }, row.original.note ?? '') },
  { accessorKey: 'createdAt', header: t('redirects.columns.created'), cell: ({ row }) => timeAgo(row.original.createdAt) },
  {
    id: 'actions',
    cell: ({ row }) => can('redirects.manage')
      ? h('div', { class: 'flex justify-end gap-1' }, [
          h(UButton, {
            'icon': 'i-lucide-pencil',
            'color': 'neutral',
            'variant': 'ghost',
            'size': 'sm',
            'aria-label': t('redirects.editLabel', { from: row.original.from }),
            'onClick': () => openEdit(row.original)
          }),
          h(UButton, {
            'icon': 'i-lucide-trash',
            'color': 'neutral',
            'variant': 'ghost',
            'size': 'sm',
            'aria-label': t('redirects.removeLabel', { from: row.original.from }),
            'onClick': () => remove(row.original)
          })
        ])
      : null
  }
])
</script>

<template>
  <UDashboardPanel id="redirects">
    <template #header>
      <UDashboardNavbar :title="t('redirects.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="can('redirects.manage')"
            icon="i-lucide-plus"
            :label="t('redirects.new')"
            @click="openNew"
          />
        </template>
      </UDashboardNavbar>
      <UDashboardToolbar>
        <template #left>
          <UInput
            v-model="search"
            icon="i-lucide-search"
            :placeholder="t('redirects.search')"
            :aria-label="t('redirects.search')"
            class="w-full sm:w-72"
          />
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <p class="text-sm text-muted">
        {{ t('redirects.intro') }}
      </p>
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <UTable v-else :data="data.items" :columns="columns">
        <template #empty>
          <ListEmpty icon="i-lucide-signpost" :title="t('redirects.empty')" />
        </template>
      </UTable>
      <ListPager v-model:page="page" :total="data.total" :per-page="data.perPage" />

      <UModal v-model:open="createOpen" :title="editing ? t('redirects.editTitle', { from: editing.from }) : t('redirects.new')">
        <template #body>
          <UForm
            :validate-on="['input', 'change']"
            :schema="CreateRedirectInput"
            :state="state"
            class="flex flex-col gap-4"
            @submit="onCreate"
          >
            <UFormField
              :label="t('redirects.columns.from')"
              name="from"
              required
              :help="t('redirects.fromHelp')"
            >
              <UInput
                v-model="state.from"
                :placeholder="t('redirects.fromPlaceholder')"
                class="w-full font-mono"
                :disabled="!!editing"
              />
            </UFormField>
            <UFormField
              :label="t('redirects.columns.to')"
              name="to"
              required
              :help="t('redirects.toHelp')"
            >
              <UInput v-model="state.to" :placeholder="t('redirects.toPlaceholder')" class="w-full font-mono" />
            </UFormField>
            <UFormField :label="t('redirects.columns.status')" name="status">
              <USelect
                v-model="state.status"
                :items="statuses"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="t('redirects.columns.note')" name="note" :help="t('redirects.noteHelp')">
              <UInput v-model="state.note" class="w-full" />
            </UFormField>
            <div class="flex justify-end gap-2">
              <UButton
                color="neutral"
                variant="ghost"
                :label="t('common.actions.cancel')"
                @click="createOpen = false"
              />
              <UButton type="submit" :label="t('common.actions.save')" />
            </div>
          </UForm>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>

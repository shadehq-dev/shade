<script setup lang="ts">
import type { FormSubmitEvent, TableColumn } from '@nuxt/ui'
import { CreateRedirectInput, type Redirect } from '../../shared/redirects'
import type { Paginated } from '../../../../platform/common'

/**
 * The site's redirects (decision 0012): old paths that send visitors elsewhere. Renamed pages add theirs when
 * published; editors add and remove others here. Changes rebuild the site.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
useSeoMeta({ title: () => t('redirects.title') })

const UButton = resolveComponent('UButton')
const UBadge = resolveComponent('UBadge')

const search = ref('')
const page = ref(1)
watch(search, () => {
  page.value = 1
})
const { data, refresh } = await useFetch<Paginated<Redirect>>('/api/redirects', {
  query: { search, page, perPage: 50 },
  default: () => ({ items: [], total: 0, page: 1, perPage: 50 })
})

const createOpen = ref(false)
const state = reactive<{ from?: string, to?: string, status: 301 | 302 }>({ status: 301 })
const statuses = computed(() => [
  { label: t('redirects.status.301'), value: 301 },
  { label: t('redirects.status.302'), value: 302 }
])

async function onCreate(event: FormSubmitEvent<CreateRedirectInput>) {
  try {
    await $fetch('/api/redirects', { method: 'POST', body: event.data })
    createOpen.value = false
    Object.assign(state, { from: undefined, to: undefined, status: 301 })
    toast.add({ title: t('redirects.saved'), description: t('redirects.siteWillRebuild'), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('redirects.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function remove(redirect: Redirect) {
  const ok = await confirm({ title: t('redirects.removeTitle', { from: redirect.from }), confirmLabel: t('common.actions.remove'), danger: true })
  if (!ok) return
  try {
    await $fetch(`/api/redirects/${redirect.id}`, { method: 'DELETE' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('redirects.removeFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const columns = computed<TableColumn<Redirect>[]>(() => [
  { accessorKey: 'from', header: t('redirects.columns.from'), cell: ({ row }) => h('code', row.original.from) },
  { accessorKey: 'to', header: t('redirects.columns.to'), cell: ({ row }) => h('code', row.original.to) },
  { accessorKey: 'status', header: t('redirects.columns.status'), cell: ({ row }) => h(UBadge, { variant: 'subtle', color: 'neutral' }, () => String(row.original.status)) },
  { accessorKey: 'source', header: t('redirects.columns.source'), cell: ({ row }) => t(`redirects.source.${row.original.source}`) },
  { accessorKey: 'createdAt', header: t('redirects.columns.created'), cell: ({ row }) => timeAgo(row.original.createdAt) },
  {
    id: 'actions',
    cell: ({ row }) => can('redirects.manage')
      ? h('div', { class: 'text-right' }, h(UButton, {
          'icon': 'i-lucide-trash',
          'color': 'neutral',
          'variant': 'ghost',
          'size': 'sm',
          'aria-label': t('redirects.removeLabel', { from: row.original.from }),
          'onClick': () => remove(row.original)
        }))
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
            @click="createOpen = true"
          />
        </template>
      </UDashboardNavbar>
      <UDashboardToolbar>
        <template #left>
          <UInput
            v-model="search"
            icon="i-lucide-search"
            :placeholder="t('redirects.search')"
            class="w-72"
          />
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <p class="text-sm text-muted">
        {{ t('redirects.intro') }}
      </p>
      <UTable :data="data.items" :columns="columns" :empty="t('redirects.empty')" />
      <div class="flex justify-end">
        <UPagination v-model:page="page" :items-per-page="data.perPage" :total="data.total" />
      </div>

      <UModal v-model:open="createOpen" :title="t('redirects.new')">
        <template #body>
          <UForm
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
              <UInput v-model="state.from" placeholder="/oude-pagina" class="w-full font-mono" />
            </UFormField>
            <UFormField
              :label="t('redirects.columns.to')"
              name="to"
              required
              :help="t('redirects.toHelp')"
            >
              <UInput v-model="state.to" placeholder="/nieuwe-pagina" class="w-full font-mono" />
            </UFormField>
            <UFormField :label="t('redirects.columns.status')" name="status">
              <USelect
                v-model="state.status"
                :items="statuses"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UButton type="submit" :label="t('common.actions.save')" class="w-fit self-end" />
          </UForm>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Paginated } from '../../../../kernel/common'
import type { TeamMemberSummary } from '../../../../kernel/actor'
import type { AuditEntry } from '../../shared/audit'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'audit.read' })

/**
 * The audit log (known issue 3.6): who did what and when, newest first, searchable by summary and filterable by
 * person, action, days and where it came from (admin, API, AI, system). A row opens its details: the action, the
 * target and the extra data. Summaries are written by the server in English (decision 25). Admins only (`audit.read`).
 * Export (`audit.export`, decision 0018 point 12) takes the filters into a CSV or NDJSON file, after signing in again.
 */
const { t } = useI18n()
const can = useCan()
const nameOf = useActionLabel()
useSeoMeta({ title: () => t('audit.title') })

const search = ref('')
const via = ref<'all' | AuditEntry['via']>('all')
const actorId = ref('all')
const action = ref('all')
const from = ref('')
const to = ref('')
const { list, page, error, refresh } = useApiList<AuditEntry>('/api/audit', {
  query: () => ({
    search: search.value,
    via: via.value === 'all' ? undefined : via.value,
    actorId: actorId.value === 'all' ? undefined : actorId.value,
    action: action.value === 'all' ? undefined : action.value,
    from: from.value,
    to: to.value
  }),
  perPage: 50
})

// The people (editors, admins, AI team members) and the actions recorded so far, for the filters.
const { data: people } = await useFetch<Paginated<TeamMemberSummary>>('/api/team', { query: { perPage: 100 }, default: () => ({ items: [], total: 0, page: 1, perPage: 100 }) })
const { data: actions } = await useFetch<string[]>('/api/audit/actions', { default: () => [] })
const personItems = computed(() => [{ label: t('audit.filters.everyone'), value: 'all' }, ...people.value.items.map(teamMember => ({ label: teamMember.name, value: teamMember.id }))])
const actionItems = computed(() => [{ label: t('audit.filters.allActions'), value: 'all' }, ...actions.value.map(value => ({ label: nameOf(value).label, value })).sort((a, b) => a.label.localeCompare(b.label))])
const viaItems = computed(() => (['all', 'admin', 'api', 'mcp', 'cli'] as const).map(value => ({ label: t(`audit.via.${value}`), value })))
/** The filters that are on, each a chip that takes it off (ListFilters). */
const activeFilters = computed<{ label: string, clear: () => void }[]>(() => [
  ...(actorId.value !== 'all' ? [{ label: `${t('audit.filters.person')}: ${personItems.value.find(item => item.value === actorId.value)?.label ?? actorId.value}`, clear: () => (actorId.value = 'all') }] : []),
  ...(action.value !== 'all' ? [{ label: `${t('audit.action')}: ${nameOf(action.value).label}`, clear: () => (action.value = 'all') }] : []),
  ...(via.value !== 'all' ? [{ label: `${t('audit.columns.via')}: ${t(`audit.via.${via.value}`)}`, clear: () => (via.value = 'all') }] : []),
  ...(from.value ? [{ label: `${t('audit.filters.from')}: ${formatDay(from.value)}`, clear: () => (from.value = '') }] : []),
  ...(to.value ? [{ label: `${t('audit.filters.to')}: ${formatDay(to.value)}`, clear: () => (to.value = '') }] : [])
])
// Exporting (decision 0018 point 12): the dialog takes the screen's filters as they are now.
const exporting = ref(false)
const exportFilters = computed(() => ({
  ...(search.value.trim() ? { search: search.value.trim() } : {}),
  ...(via.value !== 'all' ? { via: via.value } : {}),
  ...(actorId.value !== 'all' ? { actorId: actorId.value } : {}),
  ...(action.value !== 'all' ? { action: action.value } : {}),
  ...(from.value ? { from: from.value } : {}),
  ...(to.value ? { to: to.value } : {})
}))
const selected = ref<AuditEntry | null>(null)
const open = computed({
  get: () => !!selected.value,
  set: (value: boolean) => {
    if (!value) selected.value = null
  }
})

/**
 * Who did it: "Plugin <name>" for a plugin acting as itself (decision 0011; recorded as such, never read from a name,
 * which anyone could choose), else the person's or token's name, else the system.
 */
const who = (entry: AuditEntry) => entry.actorPlugin ? t('audit.plugin', { name: entry.actorPlugin }) : entry.actorName ?? t('audit.nobody')

const UButton = resolveComponent('UButton')
const RelativeTime = resolveComponent('RelativeTime')
// On a phone only What stays: who and when show as a muted line under it, and where it came from is in the details.
const columns = computed<TableColumn<AuditEntry>[]>(() => [
  { accessorKey: 'createdAt', header: t('audit.columns.when'), cell: ({ row }) => h(RelativeTime, { value: row.original.createdAt }), meta: wideOnly },
  { accessorKey: 'actorName', header: t('audit.columns.who'), cell: ({ row }) => who(row.original), meta: wideOnly },
  { accessorKey: 'via', header: t('audit.columns.via'), cell: ({ row }) => t(`audit.via.${row.original.via}`), meta: wideOnly },
  {
    accessorKey: 'summary',
    header: t('audit.columns.what'),
    cell: ({ row }) => [
      row.original.summary,
      phoneLine([`${who(row.original)} · `, h(RelativeTime, { value: row.original.createdAt })])
    ],
    meta: { class: { td: 'whitespace-normal sm:whitespace-nowrap' } }
  },
  {
    id: 'details',
    header: '',
    cell: ({ row }) => h(UButton, { 'icon': 'i-lucide-info', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('audit.details')}: ${row.original.summary}`, 'onClick': () => (selected.value = row.original) })
  }
])
</script>

<template>
  <UDashboardPanel id="audit">
    <template #header>
      <UDashboardNavbar :title="t('audit.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="can('audit.export')"
            icon="i-lucide-download"
            color="neutral"
            variant="outline"
            :label="t('audit.export.label')"
            data-testid="audit-export-open"
            @click="exporting = true"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex flex-col gap-2">
        <ListFilters v-model:search="search" :search-placeholder="t('audit.search')" :active="activeFilters">
          <!-- Visible labels, like the dates': a select's name must hold the value it shows (WCAG 2.5.3). -->
          <UFormField :label="t('audit.filters.person')">
            <USelect v-model="actorId" :items="personItems" class="w-full" />
          </UFormField>
          <UFormField :label="t('audit.action')">
            <USelectMenu
              v-model="action"
              :items="actionItems"
              value-key="value"
              class="w-full"
            />
          </UFormField>
          <UFormField :label="t('audit.columns.via')">
            <USelect v-model="via" :items="viaItems" class="w-full" />
          </UFormField>
          <UFormField :label="t('audit.filters.from')">
            <UInput
              v-model="from"
              type="date"
              :max="to || undefined"
              class="w-full"
            />
          </UFormField>
          <UFormField :label="t('audit.filters.to')">
            <UInput
              v-model="to"
              type="date"
              :min="from || undefined"
              class="w-full"
            />
          </UFormField>
        </ListFilters>
        <p class="text-xs text-muted">
          {{ t('audit.filters.englishNote') }}
        </p>
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <UTable v-else :data="list.items" :columns="columns">
          <template #empty>
            <ListEmpty icon="i-lucide-scroll-text" :title="t('audit.empty')" />
          </template>
        </UTable>
        <ListPager v-model:page="page" :total="list.total" :per-page="list.perPage" />
      </div>

      <USlideover v-model:open="open" :title="t('audit.details')">
        <template #body>
          <dl v-if="selected" class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt class="text-muted">
              {{ t('audit.columns.when') }}
            </dt>
            <dd>{{ formatDate(selected.createdAt) }}</dd>
            <dt class="text-muted">
              {{ t('audit.columns.who') }}
            </dt>
            <dd>{{ who(selected) }}</dd>
            <dt class="text-muted">
              {{ t('audit.columns.via') }}
            </dt>
            <dd>{{ t(`audit.via.${selected.via}`) }}</dd>
            <dt class="text-muted">
              {{ t('audit.action') }}
            </dt>
            <dd>
              {{ nameOf(selected.action).label }}
              <span class="block font-mono text-xs text-muted">{{ selected.action }}</span>
            </dd>
            <dt class="text-muted">
              {{ t('audit.target') }}
            </dt>
            <dd class="font-mono break-all">
              {{ selected.targetType }}{{ selected.targetId ? ` ${selected.targetId}` : '' }}
            </dd>
            <dt class="text-muted">
              {{ t('audit.columns.what') }}
            </dt>
            <dd>{{ selected.summary }}</dd>
          </dl>
          <pre v-if="selected?.meta" class="mt-4 overflow-auto rounded-lg bg-muted p-3 text-xs">{{ JSON.stringify(selected.meta, null, 2) }}</pre>
        </template>
      </USlideover>
      <AuditExportModal v-if="exporting" :filters="exportFilters" @close="exporting = false" />
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { FailedEventDelivery } from '../../../events/shared'
import type { ErrorGroup, ErrorLevel, ErrorStatus, SecurityAlert } from '../../shared/errors'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'errors.read' })

/**
 * The error log and security alerts (decision 0018): error groups, last seen first, with their source, how often they
 * happened over the last 14 days and the latest sample; Resolve, and a resolved group opens again when its error
 * happens again. Below, the deliveries of events that gave up (decision 0014 point 4), each sent again with Resend, and
 * the security alerts the rules raised. Admins only (`errors.read`); resolving needs
 * `errors.manage`.
 */
const { t, locale } = useI18n()
const can = useCan()
const toast = useToast()
useSeoMeta({ title: () => t('errors.title') })

const status = ref<ErrorStatus>('open')
const source = ref('all')
// The Plugins page's health card links here with `?level=warning`.
const route = useRoute()
const level = ref<ErrorLevel | 'all'>(route.query.level === 'warning' || route.query.level === 'error' ? route.query.level : 'all')
const search = ref('')
const { list, page, error, refresh } = useApiList<ErrorGroup>('/api/errors', {
  query: () => ({ status: status.value, source: source.value === 'all' ? undefined : source.value, level: level.value === 'all' ? undefined : level.value, search: search.value }),
  perPage: 50
})
const { data: alerts, refresh: refreshAlerts } = await useFetch<SecurityAlert[]>('/api/errors/alerts', { default: () => [] })
const { list: deliveries, page: deliveriesPage, error: deliveriesError, refresh: refreshDeliveries } = useApiList<FailedEventDelivery>('/api/errors/deliveries', { perPage: 50 })

/** Sends a delivery that gave up again: its subscriber gets the event once more, on the worker. */
const resending = ref<string | null>(null)
async function resend(delivery: FailedEventDelivery) {
  resending.value = delivery.id
  try {
    await $fetch(`/api/errors/deliveries/${delivery.id}/resend`, { method: 'POST' })
    toast.add({ title: t('errors.deliveries.resent'), color: 'success' })
    await refreshDeliveries()
  } catch (failure) {
    toast.add({ title: t('errors.deliveries.resendFailed'), description: apiErrorMessage(failure), color: 'error' })
  } finally {
    resending.value = null
  }
}

const statusItems = computed(() => (['open', 'resolved', 'all'] as const).map(value => ({ label: t(`errors.statuses.${value}`), value })))
const sourceItems = computed(() => [
  { label: t('errors.allSources'), value: 'all' },
  ...(['api', 'hook', 'job', 'sandbox', 'site'] as const).map(value => ({ label: t(`errors.sources.${value}`), value }))
])
const levelItems = computed(() => [
  { label: t('errors.allLevels'), value: 'all' },
  ...(['error', 'warning'] as const).map(value => ({ label: t(`errors.levels.${value}`), value }))
])
const sourceLabel = (value: string) => (value.startsWith('plugin:') ? t('errors.sources.plugin', { name: value.slice('plugin:'.length) }) : t(`errors.sources.${value}`))
/** The filters that are on, each a chip that takes it off (ListFilters); Open is where the screen starts. */
const activeFilters = computed<{ label: string, clear: () => void }[]>(() => [
  ...(status.value !== 'open' ? [{ label: `${t('errors.status')}: ${t(`errors.statuses.${status.value}`)}`, clear: () => (status.value = 'open') }] : []),
  ...(source.value !== 'all' ? [{ label: `${t('errors.source')}: ${sourceLabel(source.value)}`, clear: () => (source.value = 'all') }] : []),
  ...(level.value !== 'all' ? [{ label: `${t('errors.level')}: ${t(`errors.levels.${level.value}`)}`, clear: () => (level.value = 'all') }] : [])
])

const mayChange = computed(() => can('errors.manage'))
const changing = ref<string | null>(null)
const undoToast = useUndoToast()
async function setResolved(group: ErrorGroup, resolved: boolean) {
  changing.value = group.id
  try {
    // What the admin saw: a group that happened again since then stays open.
    const updated = await $fetch<ErrorGroup>(`/api/errors/${group.id}/resolved`, { method: 'PUT', body: resolved ? { resolved, seenAt: group.lastSeenAt } : { resolved } })
    if (selected.value?.id === group.id) selected.value = updated
    if (resolved && !updated.resolvedAt) toast.add({ title: t('errors.stillOpen'), color: 'warning' })
    else if (resolved) undoToast(t('errors.resolved'), () => setResolved(group, false))
    else toast.add({ title: t('errors.reopened'), color: 'success' })
    await refresh()
  } catch (failure) {
    toast.add({ title: t('errors.changeFailed'), description: apiErrorMessage(failure), color: 'error' })
  } finally {
    changing.value = null
  }
}

const selected = ref<ErrorGroup | null>(null)
const open = computed({
  get: () => !!selected.value,
  set: (value: boolean) => {
    if (!value) selected.value = null
  }
})

/** The count over the last 14 days as small bars; the total is its accessible name. */
function daily(group: ErrorGroup) {
  const highest = Math.max(1, ...group.daily)
  const total = group.daily.reduce((sum, count) => sum + count, 0)
  return h('div', { 'class': 'flex h-6 items-end gap-px', 'role': 'img', 'aria-label': t('errors.daily', { count: total }) },
    group.daily.map(count => h('span', { class: count ? 'w-1.5 rounded-sm bg-error' : 'w-1.5 rounded-sm bg-accented', style: { height: `${Math.max(8, Math.round((count / highest) * 100))}%` } })))
}

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const RelativeTime = resolveComponent('RelativeTime')
const columns = computed<TableColumn<ErrorGroup>[]>(() => [
  // On a phone the error stays: its source, when it was last seen and how often go under it.
  { accessorKey: 'lastSeenAt', header: t('errors.columns.lastSeen'), cell: ({ row }) => h(RelativeTime, { value: row.original.lastSeenAt }), meta: wideOnly },
  { accessorKey: 'source', header: t('errors.columns.source'), cell: ({ row }) => h(UBadge, { variant: 'subtle', color: 'neutral' }, () => sourceLabel(row.original.source)), meta: wideOnly },
  {
    accessorKey: 'message',
    header: t('errors.columns.error'),
    cell: ({ row }) => h('div', { class: 'flex max-w-xl flex-col items-start gap-1 whitespace-normal' }, [
      // A warning says so; an error is the rest of the list (decision 0018 point 2).
      row.original.level === 'warning' ? h(UBadge, { 'variant': 'subtle', 'color': 'warning', 'size': 'sm', 'data-testid': 'error-level-warning' }, () => t('errors.levels.warning')) : null,
      h('span', { class: 'font-medium text-highlighted break-all' }, `${row.original.name}: ${serverMessage(row.original.message).slice(0, 200)}`),
      row.original.path ? h('span', { class: 'font-mono text-xs text-muted break-all' }, `${row.original.method ?? ''} ${row.original.path}`.trim()) : null,
      phoneLine([`${sourceLabel(row.original.source)} · `, h(RelativeTime, { value: row.original.lastSeenAt }), ` · ${t('errors.alerts.times', { count: row.original.count }, row.original.count)}`]),
      row.original.resolvedAt
        ? h(UBadge, { variant: 'subtle', color: 'success', size: 'sm' }, () => t('errors.resolvedBadge'))
        : row.original.reopenedAt ? h(UBadge, { variant: 'subtle', color: 'warning', size: 'sm' }, () => t('errors.happenedAgain')) : null
    ])
  },
  { accessorKey: 'count', header: t('errors.columns.count'), meta: wideOnly },
  { id: 'daily', header: t('errors.columns.daily'), cell: ({ row }) => daily(row.original), meta: wideOnly },
  {
    id: 'actions',
    header: '',
    cell: ({ row }) => h('div', { class: 'flex justify-end gap-1' }, [
      h(UButton, { 'icon': 'i-lucide-info', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('errors.details')}: ${row.original.name}`, 'onClick': () => (selected.value = row.original) }),
      mayChange.value
        ? h(UButton, {
            label: row.original.resolvedAt ? t('errors.reopen') : t('errors.resolve'),
            color: 'neutral',
            variant: 'outline',
            size: 'sm',
            loading: changing.value === row.original.id,
            onClick: () => setResolved(row.original, !row.original.resolvedAt)
          })
        : null
    ])
  }
])

const deliveryColumns = computed<TableColumn<FailedEventDelivery>[]>(() => [
  {
    id: 'event',
    header: t('errors.deliveries.columns.event'),
    cell: ({ row }) => h('div', { class: 'flex flex-col items-start gap-1 whitespace-normal' }, [
      h('span', { class: 'font-mono text-sm text-highlighted break-all' }, row.original.event?.name ?? t('errors.deliveries.eventGone')),
      row.original.event ? h('span', { class: 'text-xs text-muted break-all' }, `${row.original.event.subject.type} ${row.original.event.subject.id}`) : null,
      phoneLine([`${row.original.subscriber} · ${t('errors.deliveries.tries', { count: row.original.attempts }, row.original.attempts)}`])
    ])
  },
  { accessorKey: 'subscriber', header: t('errors.deliveries.columns.subscriber'), meta: wideOnly },
  { accessorKey: 'attempts', header: t('errors.deliveries.columns.tries'), meta: wideOnly },
  { id: 'error', header: t('errors.deliveries.columns.error'), cell: ({ row }) => h('span', { class: 'block max-w-md whitespace-normal break-all text-sm' }, row.original.error ?? ''), meta: wideOnly },
  { id: 'failedAt', header: t('errors.deliveries.columns.failedAt'), cell: ({ row }) => (row.original.failedAt ? h(RelativeTime, { value: row.original.failedAt }) : ''), meta: wideOnly },
  {
    id: 'actions',
    header: '',
    cell: ({ row }) => (mayChange.value && row.original.event
      ? h('div', { class: 'flex justify-end' }, [h(UButton, {
          'label': t('errors.deliveries.resend'),
          'aria-label': t('errors.deliveries.resendOne', { event: row.original.event.name, subscriber: row.original.subscriber }),
          'color': 'neutral',
          'variant': 'outline',
          'size': 'sm',
          'loading': resending.value === row.original.id,
          'onClick': () => resend(row.original)
        })])
      : null)
  }
])

const fields = computed(() => {
  const group = selected.value
  if (!group) return []
  return [
    [t('errors.fields.firstSeen'), formatDate(group.firstSeenAt)],
    [t('errors.fields.lastSeen'), formatDate(group.lastSeenAt)],
    [t('errors.fields.count'), String(group.count)],
    [t('errors.fields.source'), sourceLabel(group.source)],
    // A browser's text is its own, or anyone's (decision 0018): said so, never taken for SHADE's.
    [t('errors.fields.reported'), t(`errors.reported.${group.reported}`)],
    ...(group.plugin ? [[t('errors.fields.plugin'), group.plugin]] : []),
    ...(group.scope ? [[t('errors.fields.scope'), group.scope]] : []),
    ...(group.path ? [[t('errors.fields.request'), `${group.method ?? ''} ${group.path}`.trim()]] : []),
    ...(group.requestId ? [[t('errors.fields.requestId'), group.requestId]] : []),
    [t('errors.fields.version'), group.version]
  ] as [string, string][]
})

// The alerts job runs every minute: the list follows without a reload.
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  timer = setInterval(() => void refreshAlerts(), 60_000)
})
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <UDashboardPanel id="errors">
    <template #header>
      <UDashboardNavbar :title="t('errors.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex flex-col gap-8">
        <section class="flex flex-col gap-2" aria-labelledby="errors-groups">
          <h2 id="errors-groups" class="sr-only">
            {{ t('errors.title') }}
          </h2>
          <p class="text-sm text-muted">
            {{ t('errors.intro') }}
          </p>
          <ListFilters v-model:search="search" :search-placeholder="t('errors.search')" :active="activeFilters">
            <!-- Visible labels: a select's name must hold the value it shows (WCAG 2.5.3). -->
            <UFormField :label="t('errors.status')">
              <USelect v-model="status" :items="statusItems" class="w-full" />
            </UFormField>
            <UFormField :label="t('errors.source')">
              <USelect v-model="source" :items="sourceItems" class="w-full" />
            </UFormField>
            <UFormField :label="t('errors.level')">
              <USelect
                v-model="level"
                :items="levelItems"
                class="w-full"
                data-testid="error-level-filter"
              />
            </UFormField>
          </ListFilters>
          <ListError v-if="error" :error="error" @retry="refresh()" />
          <template v-else>
            <UTable :data="list.items" :columns="columns" data-testid="error-groups">
              <template #empty>
                <ListEmpty icon="i-lucide-bug" :title="status === 'open' ? t('errors.emptyOpen') : t('errors.empty')" />
              </template>
            </UTable>
            <ListPager v-model:page="page" :total="list.total" :per-page="list.perPage" />
          </template>
        </section>

        <section id="failed-deliveries" class="flex flex-col gap-2" aria-labelledby="errors-deliveries">
          <h2 id="errors-deliveries" class="font-semibold text-highlighted">
            {{ t('errors.deliveries.title') }}
          </h2>
          <p class="text-sm text-muted">
            {{ t('errors.deliveries.intro') }}
          </p>
          <ListError v-if="deliveriesError" :error="deliveriesError" @retry="refreshDeliveries()" />
          <template v-else>
            <UTable :data="deliveries.items" :columns="deliveryColumns" data-testid="failed-deliveries">
              <template #empty>
                <ListEmpty icon="i-lucide-send" :title="t('errors.deliveries.empty')" />
              </template>
            </UTable>
            <ListPager v-model:page="deliveriesPage" :total="deliveries.total" :per-page="deliveries.perPage" />
          </template>
        </section>

        <section class="flex flex-col gap-2" aria-labelledby="errors-alerts">
          <h2 id="errors-alerts" class="font-semibold text-highlighted">
            {{ t('errors.alerts.title') }}
          </h2>
          <p class="text-sm text-muted">
            {{ t('errors.alerts.intro') }}
          </p>
          <ListEmpty v-if="!alerts.length" icon="i-lucide-shield-check" :title="t('errors.alerts.empty')" />
          <ul v-else class="flex flex-col divide-y divide-default rounded-xl border border-default" data-testid="security-alerts">
            <li v-for="alert in alerts" :key="alert.id" class="flex flex-col gap-1 p-3">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-medium text-highlighted">{{ locale === 'nl' ? alert.title.nl : alert.title.en }}</span>
                <span class="text-sm text-muted">{{ t('errors.alerts.times', { count: alert.count }, alert.count) }}</span>
                <UBadge :color="alert.emailedAt ? 'success' : 'neutral'" variant="subtle" size="sm">
                  {{ alert.emailedAt ? t('errors.alerts.emailed') : t('errors.alerts.notEmailed') }}
                </UBadge>
                <span class="text-sm text-muted">{{ formatDate(alert.firstAt) }}<template v-if="alert.lastAt !== alert.firstAt"> – {{ formatDate(alert.lastAt) }}</template></span>
              </div>
              <ul class="list-disc ps-5 text-sm">
                <li v-for="item in alert.items" :key="item" class="break-all">
                  {{ item }}
                </li>
              </ul>
            </li>
          </ul>
        </section>
      </div>

      <USlideover v-model:open="open" :title="t('errors.details')">
        <template #body>
          <template v-if="selected">
            <p class="mb-4 font-medium text-highlighted break-all">
              {{ selected.name }}: {{ serverMessage(selected.message) }}
            </p>
            <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <template v-for="[label, value] in fields" :key="label">
                <dt class="text-muted">
                  {{ label }}
                </dt>
                <dd class="break-all">
                  {{ value }}
                </dd>
              </template>
            </dl>
            <template v-if="selected.stack">
              <h3 class="mt-4 text-sm font-medium">
                {{ t('errors.fields.stack') }}
              </h3>
              <pre class="mt-1 overflow-auto rounded-lg bg-muted p-3 text-xs" tabindex="0">{{ selected.stack }}</pre>
            </template>
            <UButton
              v-if="mayChange"
              class="mt-4"
              :label="selected.resolvedAt ? t('errors.reopen') : t('errors.resolve')"
              :loading="changing === selected.id"
              @click="setResolved(selected, !selected.resolvedAt)"
            />
          </template>
        </template>
      </USlideover>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
import { inboxItemsOf } from '@shadestack/core/schema'
import type { InboxSourceView } from '~/utils/build-admin-nav'
import { inboxReader, inboxView } from '~/utils/inbox'

/**
 * The Inbox (decision 0012 point 12): what waits for the team member in every source they may see, core's and the
 * plugins' (unread submissions, reviews, orders to ship), in one list, newest first. Each source is a filter with its
 * count (`?source=<key>`, which the top bar's bell opens), and its own screen has all of it ("See all"). A row opens
 * the item; an item that would open another plugin's page or another site is left out (`inboxItemsOf`).
 */
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
useSeoMeta({ title: () => t('app.inbox.title') })

const nav = inject(ADMIN_NAV, null)
const sources = computed<InboxSourceView[]>(() => nav?.value.inbox ?? [])

/** The chosen source's key, or null for all of them. */
const chosen = computed<string | null>({
  get: () => {
    const key = typeof route.query.source === 'string' ? route.query.source : null
    return key && sources.value.some(source => source.key === key) ? key : null
  },
  set: (key) => {
    void router.replace({ query: key ? { source: key } : {} })
  }
})
const chosenSource = computed(() => sources.value.find(source => source.key === chosen.value) ?? null)

/** Each source's items, read once per visit, on a retry and when the sources change (inboxReader). */
const { items, load } = inboxReader(source => $fetch<unknown>(source.items).then(body => inboxItemsOf(body, source.plugin)))
const reload = () => void load(sources.value)
watch(() => sources.value.map(source => source.key).join(','), reload, { immediate: true })

const view = computed(() => inboxView(sources.value, items.value, chosen.value))
/** How many items the chosen source's list shows, when it has more than that. */
const shown = computed(() => {
  const read = chosenSource.value ? items.value?.[chosenSource.value.key] : undefined
  return Array.isArray(read) ? read.length : 0
})
const total = computed(() => sources.value.reduce((sum, source) => sum + source.waiting, 0))
</script>

<template>
  <UDashboardPanel id="inbox">
    <template #header>
      <AdminTopBar :title="t('app.inbox.title')" />
      <UDashboardToolbar>
        <template #left>
          <div
            role="group"
            :aria-label="t('app.inbox.filter')"
            class="flex flex-wrap gap-1.5"
            data-testid="inbox-filters"
          >
            <UButton
              :label="t('app.inbox.all')"
              :color="chosen ? 'neutral' : 'primary'"
              :variant="chosen ? 'outline' : 'soft'"
              size="sm"
              :aria-pressed="!chosen"
              @click="chosen = null"
            >
              <template #trailing>
                <UBadge
                  :label="String(total)"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                />
              </template>
            </UButton>
            <UButton
              v-for="source in sources"
              :key="source.key"
              :label="source.name"
              :icon="source.icon"
              :color="chosen === source.key ? 'primary' : 'neutral'"
              :variant="chosen === source.key ? 'soft' : 'outline'"
              size="sm"
              :aria-pressed="chosen === source.key"
              @click="chosen = source.key"
            >
              <template #trailing>
                <UBadge
                  :label="String(source.waiting)"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                />
              </template>
            </UButton>
          </div>
        </template>
        <template #right>
          <UButton
            v-if="chosenSource"
            :label="t('app.inbox.seeAll', { source: chosenSource.name })"
            :to="chosenSource.to"
            trailing-icon="i-lucide-arrow-right"
            color="neutral"
            variant="ghost"
            size="sm"
            data-testid="inbox-see-all"
          />
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <div class="flex flex-col gap-4" :aria-busy="view.state === 'loading'" data-testid="inbox-body">
        <UAlert
          v-for="source in view.failed"
          :key="source.key"
          role="alert"
          :title="t('app.inbox.failed', { source: source.name })"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :actions="[{ label: t('common.actions.retry'), color: 'neutral', variant: 'outline', onClick: reload }]"
        />
        <ListLoading v-if="view.state === 'loading'" />
        <ListEmpty
          v-else-if="view.state === 'empty'"
          icon="i-lucide-inbox"
          :title="chosenSource ? t('app.inbox.nothingIn', { source: chosenSource.name }) : t('app.topBar.nothingWaits')"
        />
        <ul v-else-if="view.state === 'list'" class="divide-y divide-default rounded-lg border border-default" data-testid="inbox-list">
          <li v-for="row in view.rows" :key="row.key">
            <NuxtLink :to="row.to" class="flex items-start gap-3 px-4 py-3 hover:bg-elevated/50 focus-visible:bg-elevated/50 focus-visible:outline-none">
              <UIcon :name="row.source.icon" class="mt-0.5 size-5 shrink-0 text-muted" aria-hidden="true" />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium text-highlighted">{{ row.title }}</span>
                <span class="block truncate text-sm text-muted">
                  {{ row.source.name }}<template v-if="row.detail"> · {{ row.detail }}</template>
                </span>
              </span>
              <RelativeTime :value="row.at" class="shrink-0 text-sm text-muted" />
            </NuxtLink>
          </li>
        </ul>
        <p v-if="chosenSource && shown && chosenSource.waiting > shown" class="text-sm text-muted">
          {{ t('app.inbox.more', { count: shown, total: chosenSource.waiting }) }}
        </p>
      </div>
    </template>
  </UDashboardPanel>
</template>

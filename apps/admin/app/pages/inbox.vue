<script setup lang="ts">
import { inboxItemsOf, type PluginInboxItem } from '@shadestack/core/schema'
import type { InboxSourceView } from '~/utils/build-admin-nav'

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

interface Row extends PluginInboxItem {
  key: string
  source: InboxSourceView
}

/** Each source's items, read once per visit and when the sources change; null while reading. */
const items = ref<Record<string, PluginInboxItem[] | 'failed'> | null>(null)
async function load() {
  const list = sources.value
  const read = await Promise.all(list.map(source => $fetch<unknown>(source.items).then(body => inboxItemsOf(body, source.plugin), () => 'failed' as const)))
  items.value = Object.fromEntries(list.map((source, index) => [source.key, read[index]!]))
}
watch(() => sources.value.map(source => source.key).join(','), () => void load(), { immediate: true })

const rows = computed<Row[]>(() => sources.value
  .filter(source => !chosen.value || source.key === chosen.value)
  .flatMap((source) => {
    const read = items.value?.[source.key]
    return Array.isArray(read) ? read.map(item => ({ ...item, key: `${source.key}:${item.id}`, source })) : []
  })
  .sort((a, b) => b.at.localeCompare(a.at)))
const failed = computed(() => sources.value.filter(source => (!chosen.value || source.key === chosen.value) && items.value?.[source.key] === 'failed'))
/** The chosen source has more than its list shows. */
const shown = computed(() => (chosenSource.value && Array.isArray(items.value?.[chosenSource.value.key]) ? (items.value[chosenSource.value.key] as PluginInboxItem[]).length : 0))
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
      <UAlert
        v-for="source in failed"
        :key="source.key"
        :title="t('app.inbox.failed', { source: source.name })"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :actions="[{ label: t('common.actions.retry'), color: 'neutral', variant: 'outline', onClick: () => void load() }]"
      />
      <ListLoading v-if="items === null" />
      <ListEmpty
        v-else-if="!rows.length && !failed.length"
        icon="i-lucide-inbox"
        :title="chosenSource ? t('app.inbox.nothingIn', { source: chosenSource.name }) : t('app.topBar.nothingWaits')"
      />
      <ul v-else-if="rows.length" class="divide-y divide-default rounded-lg border border-default" data-testid="inbox-list">
        <li v-for="row in rows" :key="row.key">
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
    </template>
  </UDashboardPanel>
</template>

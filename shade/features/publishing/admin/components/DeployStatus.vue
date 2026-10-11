<script setup lang="ts">
import type { Deploy } from '../../../settings/shared/settings'
import type { Paginated } from '../../../../platform/common'

/**
 * The site's deploy status in the sidebar, with the recent deploys and "Deploy now".
 * - Loads the last deploys on mount; polls every 10 s while the latest is `pending`, and for two minutes after a
 *   publish or "Deploy now" (deploys are debounced on the server, so one may still be on its way).
 * - The popover lists the recent deploys with their reasons, time and error.
 */
defineProps<{ collapsed?: boolean }>()

const { t } = useI18n()
const can = useCan()
const toast = useToast()

const deploys = ref<Deploy[]>([])
const latest = computed(() => deploys.value[0] ?? null)
const busy = ref(false)
let watchUntil = 0
let timer: ReturnType<typeof setTimeout> | undefined

async function load() {
  if (!can('deploy.read')) return
  try {
    deploys.value = (await $fetch<Paginated<Deploy>>('/api/deploys', { query: { perPage: 5 } })).items
  } catch {
    // The status is a convenience: keep the last known one.
  }
  schedule()
}

function schedule() {
  if (timer) clearTimeout(timer)
  if (latest.value?.status === 'pending' || Date.now() < watchUntil) timer = setTimeout(() => void load(), 10_000)
}

/** Called after something that rebuilds the site: watch for the deploy for two minutes. */
function expectDeploy() {
  watchUntil = Date.now() + 120_000
  schedule()
}

onMounted(() => void load())
onBeforeUnmount(() => timer && clearTimeout(timer))
// Publishing anywhere in the admin passes through the router; watching the route keeps this simple.
watch(() => useRoute().fullPath, () => expectDeploy())

const status = computed(() => {
  switch (latest.value?.status) {
    case 'pending': return { label: t('publishing.deployStatus.pending'), class: 'text-warning', icon: 'i-lucide-loader-circle' }
    case 'sent': return { label: t('publishing.deployStatus.sent'), class: 'text-success', icon: 'i-lucide-circle-check' }
    case 'failed': return { label: t('publishing.deployStatus.failed'), class: 'text-error', icon: 'i-lucide-circle-alert' }
    default: return { label: t('publishing.deployStatus.none'), class: 'text-muted', icon: 'i-lucide-circle-dashed' }
  }
})

async function deployNow() {
  busy.value = true
  try {
    await $fetch('/api/deploys', { method: 'POST' })
    toast.add({ title: t('publishing.deployStatus.requested'), color: 'success' })
    await load()
    expectDeploy()
  } catch (error) {
    toast.add({ title: t('publishing.deployStatus.requestFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div v-if="can('deploy.read')" class="flex items-center gap-2 px-2.5 py-1.5 text-sm">
    <UPopover :content="{ side: 'right', align: 'end' }">
      <button type="button" class="flex min-w-0 flex-1 items-center gap-2 text-left" :aria-label="t('publishing.deployStatus.log')">
        <UIcon :name="status.icon" class="size-4 shrink-0" :class="[status.class, latest?.status === 'pending' && 'animate-spin']" />
        <span v-if="!collapsed" class="flex-1 truncate text-muted">{{ status.label }}</span>
      </button>
      <template #content>
        <div class="flex w-80 flex-col gap-2 p-3 text-sm" data-testid="deploy-log">
          <p class="font-medium text-highlighted">
            {{ t('publishing.deployStatus.log') }}
          </p>
          <p v-if="!deploys.length" class="text-muted">
            {{ t('publishing.deployStatus.empty') }}
          </p>
          <div v-for="deploy in deploys" :key="deploy.id" class="flex flex-col gap-0.5 border-t border-default pt-2 first:border-0 first:pt-0">
            <div class="flex items-center justify-between gap-2">
              <span :class="deploy.status === 'failed' ? 'text-error' : deploy.status === 'pending' ? 'text-warning' : 'text-success'">
                {{ t(`publishing.deployStatus.${deploy.status}`) }}
              </span>
              <span class="text-xs text-dimmed">{{ timeAgo(deploy.createdAt) }}</span>
            </div>
            <span class="truncate text-xs text-muted">{{ deploy.reasons.join(', ') }}</span>
            <span v-if="deploy.error" class="text-xs text-error">{{ deploy.error }}</span>
          </div>
        </div>
      </template>
    </UPopover>
    <UTooltip v-if="!collapsed && can('deploy.trigger')" :text="t('publishing.deployStatus.deployNow')">
      <UButton
        icon="i-lucide-rocket"
        size="xs"
        color="neutral"
        variant="ghost"
        :loading="busy"
        :aria-label="t('publishing.deployStatus.deployNow')"
        @click="deployNow"
      />
    </UTooltip>
  </div>
</template>

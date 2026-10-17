<script setup lang="ts">
import type { Deploy } from '../../../settings/shared'
import type { Paginated } from '../../../../platform/common'

/**
 * The site's deploy status in the sidebar, with the recent deploys and "Deploy now".
 * - Loads the last deploys on mount; polls every 10 s while the latest is `pending` or sent and not yet reported
 *   (for 15 minutes after it was sent: a builder such as a Coolify webhook never reports), and for two minutes
 *   after a publish or "Deploy now" (deploys are debounced on the server, so one may still be on its way).
 * - The popover lists the recent deploys with their reasons, time and error.
 * - "Site up to date" only once the builder reported a successful build (`buildStatus`, the site runner does); a
 *   deploy that was sent but not reported shows "Sent to the builder", and a failed build "Build failed".
 */
defineProps<{ collapsed?: boolean }>()

const { t } = useI18n()
const can = useCan()
const toast = useToast()

const deploys = ref<Deploy[]>([])
const latest = computed(() => deploys.value[0] ?? null)
const busy = ref(false)
let watchUntil = 0
/** How long a sent deploy is watched for the builder's report; a builder that never reports is not polled forever. */
const REPORT_WAIT_MS = 15 * 60_000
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
  const deploy = latest.value
  const unreported = deploy?.status === 'sent' && !deploy.buildStatus && Date.now() - new Date(deploy.createdAt).getTime() < REPORT_WAIT_MS
  const waiting = deploy?.status === 'pending' || unreported
  if (waiting || Date.now() < watchUntil) timer = setTimeout(() => void load(), 10_000)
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

/** A deploy's state: its webhook call, then the builder's report of the build (when the builder reports). */
function stateOf(deploy: Deploy): 'pending' | 'failed' | 'sent' | 'built' | 'buildFailed' {
  if (deploy.status !== 'sent') return deploy.status
  return deploy.buildStatus === 'succeeded' ? 'built' : deploy.buildStatus === 'failed' ? 'buildFailed' : 'sent'
}

const STYLE = {
  pending: { class: 'text-warning', icon: 'i-lucide-loader-circle' },
  sent: { class: 'text-muted', icon: 'i-lucide-send' },
  built: { class: 'text-success', icon: 'i-lucide-circle-check' },
  failed: { class: 'text-error', icon: 'i-lucide-circle-alert' },
  buildFailed: { class: 'text-error', icon: 'i-lucide-circle-alert' }
} as const

const status = computed(() => {
  if (!latest.value) return { label: t('publishing.deployStatus.none'), class: 'text-muted', icon: 'i-lucide-circle-dashed' }
  const state = stateOf(latest.value)
  return { label: t(`publishing.deployStatus.${state}`), ...STYLE[state] }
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
      <!-- The name starts with the status it shows (WCAG 2.5.3: the visible text is part of the name). -->
      <button type="button" class="flex min-w-0 flex-1 items-center gap-2 text-left" :aria-label="`${status.label}: ${t('publishing.deployStatus.log')}`">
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
              <span :class="STYLE[stateOf(deploy)].class">
                {{ t(`publishing.deployStatus.${stateOf(deploy)}`) }}
              </span>
              <span class="text-xs text-dimmed">{{ timeAgo(deploy.createdAt) }}</span>
            </div>
            <span class="truncate text-xs text-muted">{{ deploy.reasons.join(', ') }}</span>
            <span v-if="deploy.error" class="text-xs text-error">{{ deploy.error }}</span>
            <span v-if="deploy.buildError" class="text-xs text-error">{{ deploy.buildError }}</span>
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

<script setup lang="ts">
import type { Deploy } from '../../../settings/shared/settings'
import type { Paginated } from '../../../../platform/common'

/**
 * Last deploy status in the sidebar, with "Deploy now".
 * TODO(04-site-publish):
 * - Fetch GET /api/deploys?perPage=1 on mount and poll every 10 s while the latest is `pending`
 *   (or while a publish happened in the last 60 s — the webhook is debounced 30 s).
 * - "Deploy now" → POST /api/deploys; toast; refresh.
 * - Tooltip with reasons and time; link to a deploy log page (optional).
 */
defineProps<{ collapsed?: boolean }>()

const { t } = useI18n()
const can = useCan()

const latest = ref<Deploy | null>(null)
const data = ref<Paginated<Deploy> | null>(null)
void data.value

const status = computed(() => {
  switch (latest.value?.status) {
    case 'pending': return { label: t('publishing.deployStatus.pending'), class: 'text-warning', icon: 'i-lucide-loader-circle' }
    case 'sent': return { label: t('publishing.deployStatus.sent'), class: 'text-success', icon: 'i-lucide-circle-check' }
    case 'failed': return { label: t('publishing.deployStatus.failed'), class: 'text-error', icon: 'i-lucide-circle-alert' }
    default: return { label: t('publishing.deployStatus.none'), class: 'text-muted', icon: 'i-lucide-circle-dashed' }
  }
})

async function deployNow() {
  // TODO(04-site-publish)
}
</script>

<template>
  <div v-if="can('deploy.read')" class="flex items-center gap-2 px-2.5 py-1.5 text-sm">
    <UIcon :name="status.icon" class="size-4 shrink-0" :class="status.class" />
    <span v-if="!collapsed" class="flex-1 truncate text-muted">{{ status.label }}</span>
    <UTooltip v-if="!collapsed && can('deploy.trigger')" :text="t('publishing.deployStatus.deployNow')">
      <UButton
        icon="i-lucide-rocket"
        size="xs"
        color="neutral"
        variant="ghost"
        :aria-label="t('publishing.deployStatus.deployNow')"
        @click="deployNow"
      />
    </UTooltip>
  </div>
</template>

<script setup lang="ts">
import type { PendingApproval } from '../../shared/trust'

/**
 * The approval flow's panel (decision 0007 point 6): upload a server package no trusted key signed, and the packages
 * waiting for approval, each opening `PluginApprovalModal`. Shown only while approvals are on.
 * Scaffold (plugin platform, Phase 3): markup only, not mounted yet.
 */
const { t } = useI18n()

// TODO(Dimitri): the pending list from the approvals routes, and the upload (`POST /api/plugins/approvals`); shown only
// when `TrustInfo.approvalsOn` (plugin platform design §2.3, §5 item 6).
const pending = ref<PendingApproval[]>([])
const reviewing = ref<PendingApproval | null>(null)
const file = ref<File | null>(null)
</script>

<template>
  <UPageCard :title="t('plugins.approval.title')" :description="t('plugins.approval.description')" variant="subtle">
    <UFileUpload
      v-model="file"
      accept=".json"
      :label="t('plugins.approval.upload')"
      class="w-full"
    />
    <h3 class="text-sm font-medium">
      {{ t('plugins.approval.pending') }}
    </h3>
    <p v-if="!pending.length" class="text-sm text-muted">
      {{ t('plugins.approval.none') }}
    </p>
    <ul v-else class="flex flex-col gap-2 text-sm">
      <li v-for="item in pending" :key="item.name" class="flex items-center justify-between gap-2">
        <span>{{ item.name }} {{ item.version }} <code class="text-muted">{{ item.hash.slice(0, 12) }}</code></span>
        <UButton
          color="neutral"
          variant="outline"
          size="sm"
          :label="t('plugins.approval.review')"
          @click="reviewing = item"
        />
      </li>
    </ul>
    <PluginApprovalModal v-if="reviewing" :pending="reviewing" @close="reviewing = null" />
  </UPageCard>
</template>

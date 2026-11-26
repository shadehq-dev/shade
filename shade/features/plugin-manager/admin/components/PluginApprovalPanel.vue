<script setup lang="ts">
import { MAX_PLUGIN_PACKAGE_BYTES } from '../../shared/packages'
import type { ApprovedPackageView, PendingApproval } from '../../shared/trust'

/**
 * The approval flow's panel (decision 0011 point 6): upload a server package no trusted key signed, the packages
 * waiting for approval (each reviewed in `PluginApprovalModal`, or discarded), and the approved packages, each with a
 * Revoke. Shown only while the operator switched approvals on (`TrustInfo.approvalsOn`), to admins.
 */
const props = defineProps<{ approved: ApprovedPackageView[] }>()
const emit = defineEmits<{ changed: [] }>()

const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()

const { data: pending, refresh } = await useFetch<PendingApproval[]>('/api/plugins/approvals', { default: () => [] })

const input = ref<HTMLInputElement | null>(null)
const uploading = ref(false)
const reviewing = ref<PendingApproval | null>(null)
const busy = ref<string | null>(null)

async function chosen(event: Event) {
  const picked = (event.target as HTMLInputElement).files?.[0]
  if (input.value) input.value.value = ''
  if (!picked) return
  if (picked.size > MAX_PLUGIN_PACKAGE_BYTES) {
    toast.add({ title: t('pluginManager.approval.tooLarge'), color: 'error' })
    return
  }
  let file: unknown
  try {
    file = JSON.parse(await picked.text())
  } catch {
    toast.add({ title: t('pluginManager.approval.notAPackage'), color: 'error' })
    return
  }
  uploading.value = true
  try {
    const stored = await $fetch<PendingApproval>('/api/plugins/approvals', { method: 'POST', body: { file } })
    toast.add({ title: t('pluginManager.approval.uploaded', { name: stored.name, version: stored.version }), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('pluginManager.approval.uploadFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    uploading.value = false
  }
}

async function discard(item: PendingApproval) {
  busy.value = item.name
  try {
    await $fetch(`/api/plugins/approvals/${encodeURIComponent(item.name)}/discard`, { method: 'POST' })
    toast.add({ title: t('pluginManager.approval.discarded', { name: item.name }), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('pluginManager.approval.discardFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = null
  }
}

async function revoke(item: ApprovedPackageView) {
  const ok = await confirm({
    title: t('pluginManager.approval.revokeTitle', { name: item.name }),
    description: t('pluginManager.approval.revokeDescription', { name: item.name }),
    confirmLabel: t('pluginManager.approval.revoke'),
    danger: true
  })
  if (!ok) return
  busy.value = item.id
  try {
    await $fetch(`/api/plugins/approvals/${item.id}`, { method: 'DELETE' })
    toast.add({ title: t('pluginManager.approval.revoked', { name: item.name }), color: 'success' })
    emit('changed')
  } catch (error) {
    toast.add({ title: t('pluginManager.approval.revokeFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = null
  }
}

async function onApproved() {
  reviewing.value = null
  await refresh()
  emit('changed')
}

const approvedWords = (item: ApprovedPackageView) => item.approvedBy
  ? t('pluginManager.approval.approvedItem', { name: item.name, version: item.version, by: item.approvedBy, date: formatDate(item.approvedAt) })
  : t('pluginManager.approval.approvedItemUnknown', { name: item.name, version: item.version, date: formatDate(item.approvedAt) })
</script>

<template>
  <section class="flex flex-col gap-3 rounded-xl p-4 ring ring-default" data-testid="plugin-approvals">
    <div class="flex items-start gap-4">
      <div class="min-w-0 flex-1">
        <h2 class="font-semibold text-highlighted">
          {{ t('pluginManager.approval.title') }}
        </h2>
        <p class="mt-1 text-sm text-muted">
          {{ t('pluginManager.approval.description') }}
        </p>
      </div>
      <UButton
        icon="i-lucide-upload"
        color="neutral"
        variant="outline"
        :label="t('pluginManager.approval.upload')"
        :loading="uploading"
        data-testid="plugin-approvals-upload"
        @click="input?.click()"
      />
      <input
        ref="input"
        type="file"
        accept=".json,application/json"
        class="hidden"
        data-testid="plugin-approvals-file"
        @change="chosen"
      >
    </div>

    <div>
      <h3 class="text-sm font-medium text-highlighted">
        {{ t('pluginManager.approval.pending') }}
      </h3>
      <p v-if="!pending.length" class="mt-1 text-sm text-muted">
        {{ t('pluginManager.approval.none') }}
      </p>
      <ul v-else class="flex flex-col divide-y divide-default text-sm">
        <li
          v-for="item in pending"
          :key="item.name"
          class="flex flex-wrap items-center gap-3 py-2"
          :data-testid="`plugin-approval-pending-${item.name}`"
        >
          <div class="min-w-0 flex-1">
            <p class="font-medium text-highlighted">
              {{ t('pluginManager.approval.item', { name: item.name, version: item.version }) }}
            </p>
            <p class="text-muted">
              {{ item.uploadedBy ? t('pluginManager.approval.uploadedBy', { name: item.uploadedBy, date: formatDate(item.uploadedAt) }) : t('pluginManager.approval.uploadedOn', { date: formatDate(item.uploadedAt) }) }}
              · {{ t('pluginManager.approval.findings', item.findings) }}
            </p>
            <code class="block break-all text-xs text-muted" :title="t('pluginManager.approval.hash')">{{ item.hash }}</code>
          </div>
          <UButton
            color="neutral"
            variant="ghost"
            icon="i-lucide-trash-2"
            :aria-label="t('pluginManager.approval.discardLabel', { name: item.name })"
            :title="t('pluginManager.approval.discardLabel', { name: item.name })"
            :loading="busy === item.name"
            @click="discard(item)"
          />
          <UButton
            color="warning"
            variant="subtle"
            :label="t('pluginManager.approval.review')"
            :data-testid="`plugin-approval-review-${item.name}`"
            @click="reviewing = item"
          />
        </li>
      </ul>
    </div>

    <div>
      <h3 class="text-sm font-medium text-highlighted">
        {{ t('pluginManager.approval.approved') }}
      </h3>
      <p v-if="!props.approved.length" class="mt-1 text-sm text-muted">
        {{ t('pluginManager.approval.noneApproved') }}
      </p>
      <ul v-else class="flex flex-col divide-y divide-default text-sm">
        <li
          v-for="item in props.approved"
          :key="item.id"
          class="flex items-center gap-3 py-2"
          :data-testid="`plugin-approval-approved-${item.name}`"
        >
          <div class="min-w-0 flex-1">
            <p>{{ approvedWords(item) }}</p>
            <code class="block break-all text-xs text-muted" :title="t('pluginManager.approval.hash')">{{ item.hash }}</code>
          </div>
          <UButton
            color="error"
            variant="outline"
            size="sm"
            :label="t('pluginManager.approval.revoke')"
            :aria-label="t('pluginManager.approval.revokeLabel', { name: item.name })"
            :loading="busy === item.id"
            :data-testid="`plugin-approval-revoke-${item.name}`"
            @click="revoke(item)"
          />
        </li>
      </ul>
    </div>

    <PluginApprovalModal
      v-if="reviewing"
      :pending="reviewing"
      @close="reviewing = null"
      @done="onApproved"
    />
  </section>
</template>

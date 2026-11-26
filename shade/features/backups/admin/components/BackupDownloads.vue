<script setup lang="ts">
import type { DownloadableBackup } from '../../shared/backups'

/**
 * On the Backups card, for admins (`backups.download`, decision 0007 point 10): the good backups still in the bucket, each with
 * a Download button that asks to sign in again first (the team's `TakeDataModal`, kind `backup`). The key is never here: the card says who
 * has it.
 */
const { t } = useI18n()
const { data, error } = await useFetch<DownloadableBackup[]>('/api/backups/downloads', { default: () => [] })
const chosen = ref<DownloadableBackup | null>(null)
const sizeOf = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`
</script>

<template>
  <section class="flex flex-col gap-2" data-testid="backups-downloads">
    <h3 class="font-medium text-highlighted">
      {{ t('backups.download.title') }}
    </h3>
    <p class="text-sm text-muted">
      {{ t('backups.download.help') }}
    </p>
    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      :description="apiErrorMessage(error)"
    />
    <p v-else-if="!data.length" class="text-sm text-muted">
      {{ t('backups.download.none') }}
    </p>
    <ul v-else class="flex flex-col divide-y divide-default text-sm">
      <li
        v-for="backup in data"
        :key="backup.id"
        class="flex flex-wrap items-center justify-between gap-2 py-2"
        :data-testid="`backups-download-${backup.id}`"
      >
        <span>
          {{ formatDate(backup.createdAt) }}
          <span class="ms-2 text-muted">{{ t(`backups.download.reasons.${backup.reason}`) }} · {{ sizeOf(backup.bytes) }}</span>
        </span>
        <UButton
          icon="i-lucide-download"
          color="neutral"
          variant="outline"
          size="sm"
          :label="t('backups.download.label')"
          :aria-label="t('backups.download.labelFor', { date: formatDate(backup.createdAt) })"
          @click="chosen = backup"
        />
      </li>
    </ul>
    <TakeDataModal
      v-if="chosen"
      kind="backup"
      :options="{ id: chosen.id }"
      :title="t('backups.download.modalTitle')"
      :confirm-label="t('backups.download.confirm')"
      :started="t('backups.download.started')"
      :started-help="t('backups.download.startedHelp')"
      :failed="t('backups.download.failed')"
      @close="chosen = null"
    >
      <p>
        {{ t('backups.download.what', { id: chosen.id, date: formatDate(chosen.createdAt), size: sizeOf(chosen.bytes) }) }}
      </p>
      <UAlert
        color="info"
        variant="subtle"
        icon="i-lucide-key-round"
        :description="t('backups.download.keyNote')"
        data-testid="backup-download-key-note"
      />
    </TakeDataModal>
  </section>
</template>

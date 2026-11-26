<script setup lang="ts">
/**
 * On the Settings screen, for admins (`instance.export`, decision 0007 point 11): exporting the whole instance as one readable
 * `.tar`, beside the encrypted backup. What it holds and that it is not a backup, then a button that asks to sign in
 * again first (the team's `TakeDataModal`, kind `instance`).
 */
const { t } = useI18n()
const exporting = ref(false)
</script>

<template>
  <UPageCard
    :title="t('instanceExport.title')"
    :description="t('instanceExport.description')"
    variant="subtle"
    data-testid="instance-export"
  >
    <div class="flex flex-col gap-3 text-sm">
      <p class="text-muted">
        {{ t('instanceExport.holds') }}
      </p>
      <p class="text-muted">
        {{ t('instanceExport.notBackup') }}
      </p>
      <UButton
        icon="i-lucide-package"
        color="neutral"
        variant="outline"
        class="self-start"
        :label="t('instanceExport.start')"
        data-testid="instance-export-start"
        @click="exporting = true"
      />
    </div>
    <TakeDataModal
      v-if="exporting"
      kind="instance"
      :title="t('instanceExport.modalTitle')"
      :confirm-label="t('instanceExport.confirm')"
      :started="t('instanceExport.started')"
      :started-help="t('instanceExport.startedHelp')"
      :failed="t('instanceExport.failed')"
      @close="exporting = false"
    >
      <p>
        {{ t('instanceExport.what') }}
      </p>
      <UAlert
        color="warning"
        variant="subtle"
        icon="i-lucide-shield-alert"
        :description="t('instanceExport.personalData')"
        data-testid="instance-export-personal-data"
      />
    </TakeDataModal>
  </UPageCard>
</template>

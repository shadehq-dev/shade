<script setup lang="ts">
/**
 * On the Settings screen, for admins (`instance.export`, decision 0003 point 11): exporting the whole instance as one readable
 * `.tar`, beside the encrypted backup. What it holds and that it is not a backup, then a button that asks to sign in
 * again first (`InstanceExportModal`).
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
    <InstanceExportModal v-if="exporting" @close="exporting = false" />
  </UPageCard>
</template>

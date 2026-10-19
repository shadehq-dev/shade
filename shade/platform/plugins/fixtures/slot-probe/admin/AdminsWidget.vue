<script setup lang="ts">
const { t } = useI18n()
</script>

<template>
  <p class="text-sm text-muted" data-testid="slot-probe-admins">
    {{ t('slotProbe.widgets.adminsText') }}
  </p>
</template>

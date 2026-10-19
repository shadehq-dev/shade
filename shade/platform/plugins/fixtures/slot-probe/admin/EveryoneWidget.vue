<script setup lang="ts">
const { t } = useI18n()
</script>

<template>
  <p class="text-sm text-muted" data-testid="slot-probe-everyone">
    {{ t('slotProbe.widgets.everyoneText') }}
  </p>
</template>

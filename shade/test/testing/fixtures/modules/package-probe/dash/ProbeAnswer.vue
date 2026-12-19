<script setup lang="ts">
defineProps<{ text: string }>()
</script>

<template>
  <p class="font-semibold" data-testid="dev-probe-answer">
    {{ text }}
  </p>
</template>

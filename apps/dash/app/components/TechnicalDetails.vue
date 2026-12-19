<script setup lang="ts">
/**
 * What a developer or whoever runs the instance needs (setting names, file names), folded away under "Technical
 * details" so the sentence above it reads plainly (UI review 5c). Closed until opened.
 */
const { t } = useI18n()
const open = ref(false)
</script>

<template>
  <UCollapsible v-model:open="open" data-testid="technical-details">
    <UButton
      color="neutral"
      variant="link"
      size="xs"
      class="-ms-1 px-1"
      trailing-icon="i-lucide-chevron-down"
      :label="t('common.technicalDetails')"
    />
    <template #content>
      <div class="pt-1 text-xs opacity-80">
        <slot />
      </div>
    </template>
  </UCollapsible>
</template>

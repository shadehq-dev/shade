<script setup lang="ts">
/**
 * For every editor who may read the site. Its markup checks the package's stylesheet (decision 0056): `hidden md:block`
 * shows on wide screens, in the card and in its modal, which opens outside the dashboard's markup; and its own
 * unscoped style for `body` changes nothing outside the plugin's markup.
 */
const { t } = useI18n()
</script>

<template>
  <div class="flex flex-col gap-2">
    <p class="text-sm text-muted" data-testid="slot-probe-everyone">
      {{ t('slotProbe.widgets.everyoneText') }}
    </p>
    <p class="hidden text-sm md:block" data-testid="slot-probe-wide">
      {{ t('slotProbe.widgets.wide') }}
    </p>
    <UModal :title="t('slotProbe.widgets.detailsTitle')">
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        class="w-fit"
        :label="t('slotProbe.widgets.details')"
      />
      <template #body>
        <p class="hidden md:block" data-testid="slot-probe-modal-wide">
          {{ t('slotProbe.widgets.modalWide') }}
        </p>
      </template>
    </UModal>
  </div>
</template>

<style>
/* Unscoped on purpose: a package's own styles apply inside its markup only, never to the admin's body. */
body {
  letter-spacing: 3px;
}
</style>

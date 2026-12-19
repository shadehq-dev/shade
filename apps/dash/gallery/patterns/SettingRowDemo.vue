<script setup lang="ts">
/** `SettingRow`: on, off, with the server's message, and read only (a lock beside the label, the switch disabled). */
const { t } = useI18n()
const on = ref(true)
const off = ref(false)
const failing = ref(true)
</script>

<template>
  <div class="flex max-w-2xl flex-col divide-y divide-default [&>*]:py-3 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
    <SettingRow v-model="on" :label="t('gallery.patterns.settingRow.on')" :description="t('gallery.patterns.settingRow.onHelp')" />
    <SettingRow v-model="off" :label="t('gallery.patterns.settingRow.off')" :description="t('gallery.patterns.settingRow.offHelp')" />
    <SettingRow v-model="failing" :label="t('gallery.patterns.settingRow.error')" :error="t('gallery.patterns.settingRow.errorText')" />
    <SettingRow
      :model-value="true"
      :label="t('gallery.patterns.settingRow.readOnly')"
      :description="t('gallery.patterns.settingRow.readOnlyHelp')"
      disabled
    >
      <template #hint>
        <span class="inline-flex items-center gap-1">
          <UIcon name="i-lucide-lock" class="size-3.5" />
          {{ t('gallery.patterns.settingRow.locked') }}
        </span>
      </template>
    </SettingRow>
  </div>
</template>

<script setup lang="ts">
/** `CopyField`: a script tag, a masked key, and a long value that is cut off. */
const { t } = useI18n()
const script = '<script defer src="https://admin.example.org/a.js" data-site="site_4f2a"></' + 'script>'
</script>

<template>
  <div class="flex max-w-2xl flex-col gap-4">
    <CopyField :label="t('gallery.patterns.copyField.script')" :value="script" />
    <CopyField :label="t('gallery.patterns.copyField.key')" value="shd_example_8c1f0e6b2a9d4c7e" masked />
    <CopyField :label="t('gallery.patterns.copyField.dsn')" value="https://3f9c2b1a8e7d4c6b9a0f1e2d3c4b5a69@errors.example.org/api/42/store/?sentry_version=7" />
  </div>
</template>

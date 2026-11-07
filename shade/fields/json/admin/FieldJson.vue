<script setup lang="ts">
import type { FieldOf } from '../../descriptor'

/**
 * A json field in an entry's form: how much it holds and which plugin checks it, read only. The plugin that checks it
 * edits it in a screen or panel of its own; the form keeps the value as it is.
 */
const props = defineProps<{ field: FieldOf<'json'>, path?: string }>()
const model = defineModel<unknown>()
const { t } = useI18n()
const plugin = computed(() => props.field.check.split(':')[0])
const kb = computed(() => (model.value === null || model.value === undefined ? 0 : Math.max(1, Math.ceil(new TextEncoder().encode(JSON.stringify(model.value)).length / 1024))))
</script>

<template>
  <p class="text-sm text-muted">
    {{ kb ? t('entries.json.summary', { kb, plugin }) : t('entries.json.empty', { plugin }) }}
  </p>
</template>

<script setup lang="ts">
import { idsIn, type NodeTree } from '@shadestack/tree'
import type { FieldOf } from '../../descriptor'

/**
 * A tree field in an entry's form: what it holds, read only. Its elements are built in the website editor (editor plan
 * C3), which a plugin's panel beside the form opens; the form keeps the value as it is.
 */
defineProps<{ field: FieldOf<'tree'>, path?: string }>()
const model = defineModel<NodeTree | null>()
const { t } = useI18n()
const count = computed(() => idsIn(model.value?.nodes ?? []).size)
</script>

<template>
  <p class="text-sm text-muted">
    {{ count ? t('entries.tree.summary', { count }, count) : t('entries.tree.empty') }}
  </p>
</template>

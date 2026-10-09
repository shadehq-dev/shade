<script setup lang="ts">
import type { BlockTree } from '../../../blocks/types'
import type { FieldOf } from '../../../features/entries/shared/fields'

/**
 * Block layout inside any collection entry (pages use the full visual editor instead).
 * TODO(09-collections): compact outline + BlockForm (reuse VisualOutline/VisualInspector pieces with a local
 * editor state), restricted to `field.allowed` block types.
 */
defineProps<{ field: FieldOf<'blocks'> }>()
const model = defineModel<BlockTree>({ default: () => [] })
const { t } = useI18n()
</script>

<template>
  <div class="rounded-md border border-dashed border-default p-3 text-sm text-muted">
    {{ t('app.fields.blocks.count', model.length) }}
  </div>
</template>

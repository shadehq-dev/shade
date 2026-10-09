<script setup lang="ts">
import type { SerializedBlockDefinition } from '../../../../blocks'
import type { BlockNode } from '../../../../blocks/types'
import { VueDraggable } from 'vue-draggable-plus'
import { ancestorTypes, dropToMove, type OutlineDropEvent } from '../utils/outline'

/**
 * Nested block outline with drag and drop (vue-draggable-plus / SortableJS).
 * - Lists are bound one-way to the editor tree: a drop becomes `editor.move(id, position)` (see utils/outline.ts),
 *   which applies the nesting rules; refused drops snap back with a message.
 * - Keyboard: Alt+↑/↓ moves the selected block within its parent; the row menu does the same.
 */
defineProps<{
  definitions: Map<string, SerializedBlockDefinition>
}>()

const { t } = useI18n()
const editor = useEditor()

const pickerOpen = ref(false)
/** Where the picker inserts (the "+" button that opened it). */
const insertAt = ref<{ parentId: string | null, index: number, parentType: string | null, ancestors: string[] }>({ parentId: null, index: 0, parentType: null, ancestors: [] })

function openPicker(parentId: string | null, parentType: string | null, index: number) {
  insertAt.value = { parentId, index, parentType, ancestors: ancestorTypes(editor.state.value.tree, parentId) }
  pickerOpen.value = true
}

function onPick(type: string) {
  editor.insert(type, { parentId: insertAt.value.parentId, index: insertAt.value.index })
}

const items = computed<BlockNode[]>(() => editor.state.value.tree)
/** In another language the structure is fixed: no drag and drop, no new blocks. */
const fixed = computed(() => !!editor.state.value.language)

function onEnd(event: OutlineDropEvent) {
  const move = dropToMove(event)
  if (move) editor.move(move.id, move.position)
}
</script>

<template>
  <div class="flex flex-col gap-1" data-testid="outline">
    <VueDraggable
      :model-value="items"
      group="blocks"
      handle=".outline-handle"
      :animation="150"
      :disabled="fixed"
      data-parent-id=""
      class="flex flex-col gap-0.5"
      @end="onEnd"
    >
      <VisualOutlineItem
        v-for="block in items"
        :key="block.id"
        :block="block"
        :definitions="definitions"
        :depth="0"
        @add-child="(parentId, parentType, index) => openPicker(parentId, parentType, index)"
      />
    </VueDraggable>

    <UEmpty v-if="!items.length" icon="i-lucide-blocks" :description="t('pages.editor.noBlocks')" />

    <UButton
      v-if="!fixed"
      icon="i-lucide-plus"
      color="neutral"
      variant="ghost"
      :label="t('pages.editor.addBlock')"
      class="mt-2 w-fit"
      @click="openPicker(null, null, items.length)"
    />

    <VisualBlockPicker
      v-model:open="pickerOpen"
      :definitions="definitions"
      :parent-type="insertAt.parentType"
      :ancestors="insertAt.ancestors"
      @pick="onPick"
    />
  </div>
</template>

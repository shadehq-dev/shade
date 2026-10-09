<script setup lang="ts">
import type { SerializedBlockDefinition } from '../../../../blocks'
import type { BlockNode } from '../../../../blocks/types'
import { VueDraggable } from 'vue-draggable-plus'

/**
 * Nested block outline with drag-and-drop (vue-draggable-plus / SortableJS).
 *
 * TODO(05-visual-editor):
 * - Lists are bound to local copies (`items`), never to the editor tree directly: on `@end`/`@add`, read
 *   the moved block id and its new parent/index from the event, call `editor.move(id, position)`, and let
 *   the recomputed tree re-render the lists (SortableJS must not own the data).
 * - All nested lists share `group: 'blocks'`; use SortableJS `put` to refuse drops that `canContain` rejects
 *   (so illegal drops snap back before they reach the editor).
 * - Keyboard alternative for accessibility: Alt+↑/↓ moves the selected block (move within the parent).
 */
defineProps<{
  definitions: Map<string, SerializedBlockDefinition>
}>()

const { t } = useI18n()
const editor = useEditor()

const pickerOpen = ref(false)
/** Where the picker inserts (the "+" button that opened it). */
const insertAt = ref<{ parentId: string | null, index: number, parentType: string | null }>({ parentId: null, index: 0, parentType: null })

function openPicker(parentId: string | null, parentType: string | null, index: number) {
  insertAt.value = { parentId, index, parentType }
  pickerOpen.value = true
}

function onPick(type: string) {
  editor.insert(type, { parentId: insertAt.value.parentId, index: insertAt.value.index })
}

const items = computed<BlockNode[]>(() => editor.state.value.tree)

function onEnd() {
  // TODO(05-visual-editor): translate the SortableJS event into editor.move(...)
}
</script>

<template>
  <div class="flex flex-col gap-1">
    <VueDraggable
      :model-value="items"
      group="blocks"
      handle=".outline-handle"
      :animation="150"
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
      @pick="onPick"
    />
  </div>
</template>

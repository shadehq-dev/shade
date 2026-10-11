<script setup lang="ts">
import type { SerializedBlockDefinition } from '../../../../blocks'
import type { BlockNode } from '../../../../blocks/types'
import { VueDraggable } from 'vue-draggable-plus'

/**
 * One row of the outline, recursive for containers (section, columns, column, grid).
 * TODO(05-visual-editor): collapse/expand containers (remember per block id), context menu
 * (duplicate, remove, move up/down), `@end` wiring like VisualOutline.
 */
const props = defineProps<{
  block: BlockNode
  definitions: Map<string, SerializedBlockDefinition>
  depth: number
}>()

const emit = defineEmits<{
  addChild: [parentId: string, parentType: string, index: number]
}>()

const { t } = useI18n()
const editor = useEditor()

const definition = computed(() => props.definitions.get(props.block.type))
const isContainer = computed(() => {
  const accepts = definition.value?.nesting?.accepts
  return accepts === '*' || (accepts?.length ?? 0) > 0
})
const selected = computed(() => editor.state.value.selectedId === props.block.id)

function summary(block: BlockNode): string {
  const text = block.props.headline ?? block.props.title
  return typeof text === 'string' ? text : ''
}
</script>

<template>
  <div>
    <div
      class="group flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm hover:bg-elevated"
      :class="{ 'bg-elevated ring ring-primary/40': selected }"
      @mouseenter="editor.hover(block.id)"
      @mouseleave="editor.hover(null)"
    >
      <UIcon name="i-lucide-grip-vertical" class="outline-handle size-4 shrink-0 cursor-grab text-dimmed" />
      <button type="button" class="flex min-w-0 flex-1 items-center gap-2 text-left" @click="editor.select(block.id)">
        <UIcon :name="definition?.icon ?? 'i-lucide-square-dashed'" class="size-4 shrink-0 text-muted" />
        <span class="font-medium">{{ definition?.label ?? block.type }}</span>
        <span class="truncate text-muted">{{ summary(block) }}</span>
      </button>
    </div>

    <div v-if="isContainer" class="ms-4 border-s border-default ps-1">
      <VueDraggable
        :model-value="block.children ?? []"
        group="blocks"
        handle=".outline-handle"
        :animation="150"
        class="flex min-h-6 flex-col gap-0.5"
      >
        <VisualOutlineItem
          v-for="child in block.children ?? []"
          :key="child.id"
          :block="child"
          :definitions="definitions"
          :depth="depth + 1"
          @add-child="(parentId, parentType, index) => emit('addChild', parentId, parentType, index)"
        />
      </VueDraggable>
      <UButton
        v-if="block.type !== 'columns'"
        icon="i-lucide-plus"
        size="xs"
        color="neutral"
        variant="ghost"
        :label="t('common.actions.add')"
        @click="emit('addChild', block.id, block.type, block.children?.length ?? 0)"
      />
    </div>
  </div>
</template>

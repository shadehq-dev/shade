<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { SerializedBlockDefinition } from '../../../../blocks'
import type { BlockNode } from '../../../../blocks/types'
import { VueDraggable } from 'vue-draggable-plus'
import { dropToMove, type OutlineDropEvent } from '../utils/outline'

/**
 * One row of the outline, recursive for containers (section, columns, column, grid).
 * - Containers collapse and expand (remembered per block id for the session).
 * - The row menu: duplicate, move up/down, remove.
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
const collapsed = useState<Record<string, boolean>>('outline:collapsed', () => ({}))

const definition = computed(() => props.definitions.get(props.block.type))
const isContainer = computed(() => {
  const accepts = definition.value?.nesting?.accepts
  return accepts === '*' || (accepts?.length ?? 0) > 0
})
const open = computed(() => !collapsed.value[props.block.id])
const selected = computed(() => editor.state.value.selectedId === props.block.id)
const hovered = computed(() => editor.state.value.hoveredId === props.block.id)
/** At the top of the preview right now (its `scroll-sync`): marked, and scrolled into the outline's view. */
const inView = useState<string | null>('editor:in-view', () => null)
const row = useTemplateRef('row')
watch(() => inView.value === props.block.id, (now) => {
  if (now) row.value?.scrollIntoView({ block: 'nearest' })
})
/** Columns get their children from the variant; other containers take new blocks. */
const fixedChildren = computed(() => !!definition.value?.nesting?.childrenPerVariant)
/** In another language the structure is fixed. */
const fixed = computed(() => !!editor.state.value.language)

function summary(block: BlockNode): string {
  const text = block.props.headline ?? block.props.title ?? block.props.label
  return typeof text === 'string' ? text : ''
}

const menu = computed<DropdownMenuItem[][]>(() => [[
  { label: t('pages.editor.duplicate'), icon: 'i-lucide-copy', onSelect: () => editor.duplicate(props.block.id) },
  { label: t('pages.editor.moveUp'), icon: 'i-lucide-arrow-up', kbds: ['alt', 'arrowup'], onSelect: () => editor.moveBy(props.block.id, -1) },
  { label: t('pages.editor.moveDown'), icon: 'i-lucide-arrow-down', kbds: ['alt', 'arrowdown'], onSelect: () => editor.moveBy(props.block.id, 1) }
], [
  { label: t('common.actions.remove'), icon: 'i-lucide-trash', color: 'error', onSelect: () => void editor.remove(props.block.id) }
]])

function onEnd(event: OutlineDropEvent) {
  const move = dropToMove(event)
  if (move) editor.move(move.id, move.position)
}
</script>

<template>
  <div :data-block-id="block.id" :data-block-type="block.type">
    <div
      ref="row"
      class="group flex items-center gap-1 rounded-md px-1 py-1 text-sm hover:bg-elevated"
      :class="{ 'bg-elevated ring ring-primary/40': selected, 'bg-elevated/60': hovered && !selected, 'shadow-[inset_2px_0_0_var(--ui-primary)]': inView === block.id }"
      :data-in-view="inView === block.id || undefined"
      @mouseenter="editor.hover(block.id)"
      @mouseleave="editor.hover(null)"
    >
      <UIcon name="i-lucide-grip-vertical" class="outline-handle size-4 shrink-0 cursor-grab text-dimmed" />
      <UButton
        v-if="isContainer"
        :icon="open ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
        size="xs"
        color="neutral"
        variant="link"
        class="p-0"
        :aria-label="open ? t('pages.editor.collapse') : t('pages.editor.expand')"
        @click="collapsed = { ...collapsed, [block.id]: open }"
      />
      <button
        type="button"
        class="flex min-w-0 flex-1 items-center gap-2 text-left"
        :aria-pressed="selected"
        @click="editor.select(block.id)"
      >
        <UIcon :name="definition?.icon ?? 'i-lucide-square-dashed'" class="size-4 shrink-0 text-muted" />
        <span class="font-medium">{{ definition?.label ?? block.type }}</span>
        <span class="truncate text-muted">{{ summary(block) }}</span>
      </button>
      <UDropdownMenu v-if="!fixed" :items="menu" :content="{ align: 'end' }">
        <UButton
          icon="i-lucide-ellipsis"
          size="xs"
          color="neutral"
          variant="ghost"
          class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          :class="{ 'opacity-100': selected }"
          :aria-label="t('pages.editor.blockActions', { name: definition?.label ?? block.type })"
        />
      </UDropdownMenu>
    </div>

    <div v-if="isContainer && open" class="ms-4 border-s border-default ps-1">
      <VueDraggable
        :model-value="block.children ?? []"
        group="blocks"
        handle=".outline-handle"
        :animation="150"
        :disabled="fixed"
        :data-parent-id="block.id"
        class="flex min-h-6 flex-col gap-0.5"
        @end="onEnd"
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
        v-if="!fixedChildren && !fixed"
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

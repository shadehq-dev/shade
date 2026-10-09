<script setup lang="ts">
import { createBlockNode, duplicateBlock, insertBlock, moveBlock, findBlock, removeBlock, TreeOperationError, updateBlock } from '../../../blocks'
import type { BlockTree } from '../../../blocks/types'
import type { FieldOf } from '../../../features/entries/shared/fields'
import { FIELD_BLOCKS_OPS, type FieldBlocksOps } from './ops'

/**
 * Blocks inside a collection entry (pages use the full visual editor): a compact outline where each block opens
 * its form in place. Add (the block picker, limited to `field.allowed` at the top level), reorder, duplicate,
 * remove, nest; the same tree operations and nesting rules as the page editor. In another language only the
 * text changes: the structure is fixed.
 */
const props = defineProps<{ field: FieldOf<'blocks'>, path?: string }>()
const model = defineModel<BlockTree>({ default: () => [] })
const { t } = useI18n()
const toast = useToast()
const { byType, load } = useBlockDefinitions()
void load().catch(() => null)
const translating = useFieldTranslating()
const fixed = computed(() => !!translating.value)

/** Applies a tree operation; impossible ones become a message. */
function apply(operation: (tree: BlockTree) => BlockTree): boolean {
  try {
    model.value = operation(model.value ?? [])
    return true
  } catch (error) {
    if (!(error instanceof TreeOperationError)) throw error
    toast.add({ title: t('pages.editor.cannotDoThat'), description: error.message, color: 'warning' })
    return false
  }
}

const open = ref<Set<string>>(new Set())
const pickerOpen = ref(false)
const insertAt = ref<{ parentId: string | null, parentType: string | null, index: number, ancestors: string[] }>({ parentId: null, parentType: null, index: 0, ancestors: [] })

const ops: FieldBlocksOps = {
  definitions: byType,
  open,
  fixed,
  path: computed(() => props.path ?? props.field.name),
  update: (id, patch) => apply(tree => updateBlock(tree, id, patch)),
  remove: id => apply(tree => removeBlock(tree, id)),
  duplicate: id => apply(tree => duplicateBlock(tree, id).tree),
  moveBy: (id, delta) => apply((tree) => {
    const found = findBlock(tree, id)!
    return moveBlock(tree, id, { parentId: found.parent?.id ?? null, index: found.index + delta })
  }),
  add: (parentId, parentType, index, ancestors) => {
    insertAt.value = { parentId, parentType, index, ancestors }
    pickerOpen.value = true
  }
}
provide(FIELD_BLOCKS_OPS, ops)

function onPick(type: string) {
  const node = createBlockNode(type)
  if (apply(tree => insertBlock(tree, node, { parentId: insertAt.value.parentId, index: insertAt.value.index }))) open.value = new Set([...open.value, node.id])
}
</script>

<template>
  <div class="flex flex-col gap-2" data-testid="field-blocks">
    <FieldBlocksItem
      v-for="(block, index) in model ?? []"
      :key="block.id"
      :block="block"
      :index-path="[index]"
    />
    <p v-if="!(model ?? []).length" class="text-sm text-muted">
      {{ t('app.fields.blocks.count', 0) }}
    </p>
    <UButton
      v-if="!fixed"
      icon="i-lucide-plus"
      color="neutral"
      variant="outline"
      class="w-fit"
      :label="t('pages.editor.addBlock')"
      @click="ops.add(null, null, (model ?? []).length, [])"
    />
    <VisualBlockPicker
      v-model:open="pickerOpen"
      :definitions="byType"
      :parent-type="insertAt.parentType"
      :ancestors="insertAt.ancestors"
      :only="insertAt.parentId === null ? field.allowed : undefined"
      @pick="onPick"
    />
  </div>
</template>

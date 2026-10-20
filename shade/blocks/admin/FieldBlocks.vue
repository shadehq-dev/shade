<script setup lang="ts">
import type { NodeTree } from '@shadestack/tree'
import { blockView, createBlockNode, duplicateBlock, emptyNodeTree, insertBlock, moveBlock, findBlock, removeBlock, toNodeTree, TreeOperationError, updateBlock } from '..'
import type { BlockTree } from '../types'
import type { FieldOf } from '../../fields'
import { FIELD_BLOCKS_OPS, type FieldBlocksOps } from './ops'
import BlockPicker from './BlockPicker.vue'

/**
 * Blocks inside a collection entry (pages use the full visual editor): a compact outline where each block opens
 * its form in place. Add (the block picker, limited to `field.allowed` at the top level), reorder, duplicate,
 * remove, nest; the same tree operations and nesting rules as the page editor. In another language only the
 * text changes: the structure is fixed.
 *
 * The value is a node tree (decision 0014); this editor works on its block view and writes a node tree back, until
 * the website editor replaces it (editor plan C9).
 */
const props = defineProps<{ field: FieldOf<'blocks'>, path?: string }>()
const model = defineModel<NodeTree | BlockTree>({ default: () => emptyNodeTree() })
/** The blocks of the value, as this editor shows and changes them. */
const blocks = computed<BlockTree>(() => blockView(model.value))
const { t } = useI18n()
const toast = useToast()
const { byType, load } = useBlockDefinitions()
void load().catch(() => null)
const translating = useFieldTranslating()
const fixed = computed(() => !!translating.value)

/** Applies a tree operation; impossible ones become a message. */
function apply(operation: (tree: BlockTree) => BlockTree): boolean {
  try {
    model.value = toNodeTree(operation(blocks.value))
    return true
  } catch (error) {
    if (!(error instanceof TreeOperationError)) throw error
    toast.add({ title: t('entries.blocks.cannotDoThat'), description: error.message, color: 'warning' })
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
      v-for="(block, index) in blocks"
      :key="block.id"
      :block="block"
      :index-path="[index]"
    />
    <p v-if="!blocks.length" class="text-sm text-muted">
      {{ t('app.fields.blocks.count', 0) }}
    </p>
    <UButton
      v-if="!fixed"
      icon="i-lucide-plus"
      color="neutral"
      variant="outline"
      class="w-fit"
      :label="t('entries.blocks.addBlock')"
      @click="ops.add(null, null, blocks.length, [])"
    />
    <BlockPicker
      v-model:open="pickerOpen"
      :definitions="byType"
      :parent-type="insertAt.parentType"
      :ancestors="insertAt.ancestors"
      :only="insertAt.parentId === null ? field.allowed : undefined"
      @pick="onPick"
    />
  </div>
</template>

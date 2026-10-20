<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { BlockNode } from '../types'
import { FIELD_BLOCKS_OPS } from './ops'

/**
 * One block of a blocks field: a row (type, summary, actions) that opens the block's form in place; containers
 * show their blocks below, with an add button. Recursive.
 */
const props = defineProps<{
  block: BlockNode
  /** Indices from the field's root, e.g. `[2, 0]`. */
  indexPath: number[]
  /** Types of the containers above, outermost first. */
  ancestors?: string[]
}>()

const { t } = useI18n()
const ops = inject(FIELD_BLOCKS_OPS)!
const translating = useFieldTranslating()

const definition = computed(() => ops.definitions.value.get(props.block.type))
const isOpen = computed(() => ops.open.value.has(props.block.id))
const isContainer = computed(() => {
  const accepts = definition.value?.nesting?.accepts
  return accepts === '*' || (accepts?.length ?? 0) > 0
})
/** Where this block's props are in issue and translation paths: `content.2.children.0.props`. */
const propsPath = computed(() => `${ops.path.value}.${props.indexPath.join('.children.')}.props`)
const blockTranslating = computed(() => {
  if (!translating.value) return null
  const prefix = `${propsPath.value}.`
  return { ...translating.value, missing: new Set([...translating.value.missing].filter(path => path.startsWith(prefix)).map(path => path.slice(prefix.length))) }
})

function toggle() {
  const next = new Set(ops.open.value)
  if (next.has(props.block.id)) next.delete(props.block.id)
  else next.add(props.block.id)
  ops.open.value = next
}

function summary(): string {
  const text = props.block.props.headline ?? props.block.props.title ?? props.block.props.label
  return typeof text === 'string' ? text : ''
}

const menu = computed<DropdownMenuItem[][]>(() => [[
  { label: t('entries.blocks.duplicate'), icon: 'i-lucide-copy', onSelect: () => ops.duplicate(props.block.id) },
  { label: t('entries.blocks.moveUp'), icon: 'i-lucide-arrow-up', onSelect: () => ops.moveBy(props.block.id, -1) },
  { label: t('entries.blocks.moveDown'), icon: 'i-lucide-arrow-down', onSelect: () => ops.moveBy(props.block.id, 1) }
], [
  { label: t('common.actions.remove'), icon: 'i-lucide-trash', color: 'error', onSelect: () => ops.remove(props.block.id) }
]])
</script>

<template>
  <div class="rounded-md ring ring-default" :data-block-type="block.type">
    <div class="flex items-center gap-1 px-2 py-1.5">
      <UButton
        :icon="isOpen ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
        size="sm"
        color="neutral"
        variant="ghost"
        :aria-label="isOpen ? t('entries.blocks.collapse') : t('entries.blocks.expand')"
        @click="toggle"
      />
      <button type="button" class="flex min-w-0 flex-1 items-center gap-2 text-left text-sm" @click="toggle">
        <UIcon :name="definition?.icon ?? 'i-lucide-square-dashed'" class="size-4 shrink-0 text-muted" />
        <span class="font-medium">{{ definition?.label ?? block.type }}</span>
        <span class="truncate text-muted">{{ summary() }}</span>
      </button>
      <UDropdownMenu v-if="!ops.fixed.value" :items="menu" :content="{ align: 'end' }">
        <UButton
          icon="i-lucide-ellipsis"
          size="sm"
          color="neutral"
          variant="ghost"
          :aria-label="t('entries.blocks.blockActions', { name: definition?.label ?? block.type })"
        />
      </UDropdownMenu>
    </div>

    <div v-if="isOpen && definition" class="flex flex-col gap-4 border-t border-default p-3">
      <UFormField v-if="definition.variants.length > 1 && !ops.fixed.value" :label="t('entries.blocks.style')">
        <USelect
          :model-value="block.variant ?? definition.defaultVariant"
          :items="definition.variants.map(v => ({ label: v.label, value: v.value }))"
          value-key="value"
          class="w-full"
          @update:model-value="ops.update(block.id, { variant: String($event) })"
        />
      </UFormField>
      <BlockForm
        :definition="definition"
        :model-value="block.props"
        :variant="block.variant"
        :translating="blockTranslating"
        @update:model-value="ops.update(block.id, { props: $event })"
      />
    </div>

    <div v-if="isContainer" class="flex flex-col gap-2 border-t border-default p-2 ps-6">
      <FieldBlocksItem
        v-for="(child, index) in block.children ?? []"
        :key="child.id"
        :block="child"
        :index-path="[...indexPath, index]"
        :ancestors="[...(ancestors ?? []), block.type]"
      />
      <UButton
        v-if="!ops.fixed.value && !definition?.nesting?.childrenPerVariant"
        icon="i-lucide-plus"
        size="xs"
        color="neutral"
        variant="ghost"
        class="w-fit"
        :label="t('common.actions.add')"
        @click="ops.add(block.id, block.type, block.children?.length ?? 0, [...(ancestors ?? []), block.type])"
      />
    </div>
  </div>
</template>

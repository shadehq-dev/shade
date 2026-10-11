<script setup lang="ts">
import type { SerializedBlockDefinition } from '../../../../blocks'
import type { BlockNode } from '../../../../blocks/types'
import type { PageWithDraft } from '../../shared/pages'

/**
 * Right panel: the selected block's variant and props (BlockForm from phase 02), block actions,
 * or the page settings when nothing is selected / the Page tab is active.
 * TODO(05-visual-editor): find the selected node with `findBlock(tree, selectedId)`; confirm before
 * removing a container with children; show validation issues for the selected block.
 */
const props = defineProps<{
  definitions: Map<string, SerializedBlockDefinition>
  page: PageWithDraft | null
}>()

const { t } = useI18n()
const editor = useEditor()
const tab = ref<'block' | 'page'>('block')

// TODO(05-visual-editor): replace with findBlock(editor.state.value.tree, selectedId)?.node
const selected = computed<BlockNode | null>(() => null)
const definition = computed(() => selected.value ? props.definitions.get(selected.value.type) : undefined)
</script>

<template>
  <div class="flex flex-col gap-4">
    <UTabs
      v-model="tab"
      :items="[{ label: t('pages.editor.inspectorTabs.block'), value: 'block' }, { label: t('pages.editor.inspectorTabs.page'), value: 'page' }]"
      :content="false"
      size="sm"
    />

    <template v-if="tab === 'block'">
      <template v-if="selected && definition">
        <div class="flex items-center gap-2">
          <UIcon :name="definition.icon" class="size-5 text-primary" />
          <span class="flex-1 font-medium">{{ definition.label }}</span>
          <UButton
            icon="i-lucide-copy"
            size="sm"
            color="neutral"
            variant="ghost"
            :aria-label="t('pages.editor.duplicate')"
            @click="editor.duplicate(selected.id)"
          />
          <UButton
            icon="i-lucide-trash"
            size="sm"
            color="error"
            variant="ghost"
            :aria-label="t('common.actions.remove')"
            @click="editor.remove(selected.id)"
          />
        </div>

        <UFormField v-if="definition.variants.length > 1" :label="t('pages.editor.style')">
          <USelect
            :model-value="selected.variant ?? definition.defaultVariant"
            :items="definition.variants.map(v => ({ label: v.label, value: v.value }))"
            value-key="value"
            class="w-full"
            @update:model-value="editor.setVariant(selected.id, String($event))"
          />
        </UFormField>

        <BlockForm
          :definition="definition"
          :model-value="selected.props"
          :variant="selected.variant"
          @update:model-value="editor.updateProps(selected.id, $event)"
        />
      </template>
      <UEmpty
        v-else
        icon="i-lucide-mouse-pointer-click"
        :title="t('pages.editor.noSelection.title')"
        :description="t('pages.editor.noSelection.description')"
      />
    </template>

    <EditorPageSettings v-else-if="page" :page="page" />
  </div>
</template>

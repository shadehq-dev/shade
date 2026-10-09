<script setup lang="ts">
import { findBlock, type SerializedBlockDefinition } from '../../../../blocks'
import type { PageWithDraft } from '../../shared/pages'

/**
 * Right panel: the selected block's variant and props (BlockForm), block actions, or the page settings when
 * the Page tab is active. Removing a block that holds other blocks asks first; the last save's validation issues
 * show next to the selected block's fields.
 */
const props = defineProps<{
  definitions: Map<string, SerializedBlockDefinition>
  page: PageWithDraft | null
}>()

const { t } = useI18n()
const editor = useEditor()
const confirm = useConfirm()
const tab = ref<'block' | 'page'>('block')

const found = computed(() => editor.state.value.selectedId ? findBlock(editor.state.value.tree, editor.state.value.selectedId) : null)
const { byName: sourcesByName, load: loadSources } = useDataSources()
void loadSources().catch(() => null)

/**
 * The nearest data block (List) above the selected block: its items' fields can be shown (decision 0013). On an
 * item template page, blocks outside Lists show the fields of the page's item.
 */
const bindable = computed(() => {
  if (!found.value) return undefined
  let nodes = editor.state.value.tree
  const template = props.page?.template?.collection
  let source: string | undefined = template ? `collection:${template}` : undefined
  for (const index of found.value.path.slice(0, -1)) {
    const node = nodes[index]!
    if (props.definitions.get(node.type)?.itemTemplate) source = String(node.props.source ?? '')
    nodes = node.children ?? []
  }
  if (source === undefined) return undefined
  return (sourcesByName.value.get(source)?.item ?? []).map(field => ({ name: field.name, label: field.label }))
})
const selected = computed(() => found.value?.node ?? null)
const definition = computed(() => selected.value ? props.definitions.get(selected.value.type) : undefined)
/** Where the selected block's props are in the save's issue paths: `content.2.children.0.props`. */
const issuePrefix = computed(() => found.value ? `content.${found.value.path.join('.children.')}.props` : '')
// Selecting a block in the outline or the preview shows it.
watch(() => editor.state.value.selectedId, (id) => {
  if (id) tab.value = 'block'
})

const { languages, nameOf } = useLanguages()
const language = computed(() => editor.state.value.language)
/** The selected block's untranslated text, as paths inside its props (`headline`). */
const translating = computed(() => {
  if (!language.value || !languages.value) return null
  const prefix = `${issuePrefix.value}.`
  const missing = new Set([...editor.state.value.missing].filter(path => path.startsWith(prefix)).map(path => path.slice(prefix.length)))
  return { language: nameOf(language.value), defaultLanguage: nameOf(languages.value.default), missing }
})

async function remove() {
  const block = selected.value
  if (!block) return
  if (block.children?.length) {
    const ok = await confirm({
      title: t('pages.editor.removeContainer.title', { name: definition.value?.label ?? block.type }),
      description: t('pages.editor.removeContainer.description'),
      confirmLabel: t('common.actions.remove'),
      danger: true
    })
    if (!ok) return
  }
  editor.remove(block.id)
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <UTabs
      v-model="tab"
      :items="[{ label: t('pages.editor.inspectorTabs.block'), value: 'block' }, { label: t('pages.editor.inspectorTabs.page'), value: 'page' }]"
      :content="false"
      size="sm"
    />

    <UAlert
      v-if="language && editor.state.value.missing.size"
      color="warning"
      variant="subtle"
      icon="i-lucide-languages"
      :title="t('entries.edit.missingTitle', { language: nameOf(language) }, editor.state.value.missing.size)"
      :description="t('entries.edit.missingDescription', { language: nameOf(languages?.default ?? '') })"
    />

    <template v-if="tab === 'block'">
      <template v-if="selected && definition">
        <div class="flex items-center gap-2">
          <UIcon :name="definition.icon" class="size-5 text-primary" />
          <span class="flex-1 font-medium">{{ definition.label }}</span>
          <template v-if="!language">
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
              @click="remove"
            />
          </template>
        </div>

        <UFormField v-if="definition.variants.length > 1 && !language" :label="t('pages.editor.style')">
          <USelect
            :model-value="selected.variant ?? definition.defaultVariant"
            :items="definition.variants.map(v => ({ label: v.label, value: v.value }))"
            value-key="value"
            class="w-full"
            @update:model-value="editor.setVariant(selected.id, String($event))"
          />
        </UFormField>

        <DataBlockSettings
          v-if="(definition.itemTemplate || definition.showsFields) && !language"
          :block="selected"
          :shows-fields="definition.showsFields"
          @update="editor.updateProps(selected.id, $event)"
        />

        <BlockForm
          :definition="definition"
          :model-value="selected.props"
          :variant="selected.variant"
          :issues="editor.state.value.issues"
          :issue-prefix="issuePrefix"
          :bindable="bindable"
          :translating="translating"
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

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
const can = useCan()
const editor = useEditor()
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
  return (sourcesByName.value.get(source)?.item ?? []).map(field => ({ name: field.name, label: field.label, kind: field.kind }))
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

/** A block showing chosen fields: its `show` list, whose labels are translated in another language. */
const showList = computed(() => (Array.isArray(selected.value?.props.show) ? selected.value!.props.show as { id?: string, field: string, label: string }[] : []))
function setShowLabel(index: number, label: string) {
  if (!selected.value) return
  editor.updateProps(selected.value.id, { ...selected.value.props, show: showList.value.map((item, at) => (at === index ? { ...item, label } : item)) })
}

/** Removing a block with children asks first (in `editor.remove`, as from the outline and the keyboard). */
async function remove() {
  if (selected.value) await editor.remove(selected.value.id)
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
          :fixed-source="definition.dataSource"
          @update="editor.updateProps(selected.id, $event)"
        />

        <!-- In another language: the labels of "What to show", one per field (decision 0015). -->
        <section v-if="definition.showsFields && language && showList.length" class="flex flex-col gap-2" data-testid="show-labels">
          <p class="text-sm font-medium">
            {{ t('data.show.translateLabels') }}
          </p>
          <UFormField v-for="(item, index) in showList" :key="item.id ?? index" :label="item.field">
            <UInput :model-value="item.label" class="w-full" @update:model-value="setShowLabel(index, String($event))" />
          </UFormField>
        </section>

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

    <template v-else-if="page">
      <!-- The latest review request, for the writer (decision 0037). -->
      <ReviewStatus :id="page.id" collection="pages" />
      <EditorPageSettings :page="page" />
      <!-- Scheduled publishing (decision 0035): here, because the editor's top bar has no room left. -->
      <PublishSchedule v-if="can('collections.pages.publish')" inline :target="{ type: 'entry', collection: 'pages', id: page.id }" />
      <!-- Going live together with other pages and entries (decision 0038). -->
      <ReleaseAdd
        v-if="can('releases.manage')"
        :id="page.id"
        collection="pages"
        block
      />
    </template>
  </div>
</template>

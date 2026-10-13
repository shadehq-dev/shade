<script setup lang="ts">
import type { BlockNode } from '../../../../blocks/types'
import type { PageWithDraft } from '../../shared/pages'

/**
 * The text view (decision 0015): while another language is edited, every text of the page in one list, the default
 * language's text next to the translation. The page's title and SEO text first, then each block's text fields and
 * the texts of its repeater items, in page order. Untranslated texts are marked. Edits go through the editor
 * (`updateProps`, `updateText`), so they autosave and undo like any other edit.
 */
const { t } = useI18n()
const editor = useEditor()
const { byType } = useBlockDefinitions()
const open = ref(false)
/** The page in the default language as saved now, fetched when the view opens (the editor holds the language's). */
const source = ref<PageWithDraft | null>(null)
watch(open, async (isOpen) => {
  const id = editor.state.value.page?.id
  if (isOpen && id) source.value = await $fetch<PageWithDraft>(`/api/pages/${id}`)
})

const TEXT_KINDS = new Set(['text', 'textarea'])

interface Row {
  key: string
  label: string
  /** Path in the content, for `missing` (`content.0.props.headline`). */
  path: string
  original: string
  value: string
  long: boolean
  set: (value: string) => void
}

const language = computed(() => editor.state.value.language)
const missing = computed(() => editor.state.value.missing)

/** Default-language blocks by id, to show the original next to the translation. */
const originals = computed(() => {
  const map = new Map<string, BlockNode>()
  const walk = (nodes: readonly BlockNode[]) => nodes.forEach((node) => {
    map.set(node.id, node)
    if (node.children) walk(node.children)
  })
  walk((source.value?.draft?.content ?? []) as BlockNode[])
  return map
})

const pageRows = computed<Row[]>(() => {
  const page = source.value ?? editor.state.value.page
  const text = (editor.state.value.text ?? {}) as { title?: string, seo?: { title?: string, description?: string } }
  if (!page) return []
  return [
    { key: 'title', label: t('pages.editor.textView.pageTitle'), path: 'title', original: page.title, value: text.title ?? '', long: false, set: value => editor.updateText({ title: value }) },
    { key: 'seo.title', label: t('pages.editor.textView.seoTitle'), path: 'seo.title', original: page.seo?.title ?? '', value: text.seo?.title ?? '', long: false, set: value => editor.updateText({ seo: { ...text.seo, title: value } }) },
    { key: 'seo.description', label: t('pages.editor.textView.seoDescription'), path: 'seo.description', original: page.seo?.description ?? '', value: text.seo?.description ?? '', long: true, set: value => editor.updateText({ seo: { ...text.seo, description: value } }) }
  ]
})

const blockGroups = computed(() => {
  const groups: { id: string, label: string, rows: Row[] }[] = []
  const walk = (nodes: readonly BlockNode[], at: string) => nodes.forEach((node, index) => {
    const definition = byType.value.get(node.type)
    const original = originals.value.get(node.id)
    const rows: Row[] = []
    for (const field of definition?.fields ?? []) {
      if (field.translatable === false) continue
      const path = `${at}.${index}.props.${field.name}`
      if (TEXT_KINDS.has(field.kind)) {
        rows.push({
          key: `${node.id}.${field.name}`,
          label: field.label,
          path,
          original: String(original?.props[field.name] ?? ''),
          value: String(node.props[field.name] ?? ''),
          long: field.kind === 'textarea',
          set: value => editor.updateProps(node.id, { [field.name]: value })
        })
      } else if (field.kind === 'repeater' && 'fields' in field) {
        const items = (node.props[field.name] as Record<string, unknown>[] | undefined) ?? []
        const originalItems = (original?.props[field.name] as Record<string, unknown>[] | undefined) ?? []
        items.forEach((item, position) => {
          const originalItem = originalItems.find(candidate => candidate.id === item.id) ?? {}
          for (const sub of field.fields as { name: string, label: string, kind: string, translatable?: boolean }[]) {
            if (!TEXT_KINDS.has(sub.kind) || sub.translatable === false) continue
            rows.push({
              key: `${node.id}.${field.name}.${String(item.id)}.${sub.name}`,
              label: `${field.label} ${position + 1} · ${sub.label}`,
              path: `${path}.${position}.${sub.name}`,
              original: String(originalItem[sub.name] ?? ''),
              value: String(item[sub.name] ?? ''),
              long: sub.kind === 'textarea',
              set: value => editor.updateProps(node.id, { [field.name]: items.map(entry => (entry === item ? { ...entry, [sub.name]: value } : entry)) })
            })
          }
        })
      }
    }
    if (rows.length) groups.push({ id: node.id, label: definition?.label ?? node.type, rows })
    if (node.children) walk(node.children, `${at}.${index}.children`)
  })
  walk(editor.state.value.tree, 'content')
  return groups
})

const untranslated = computed(() => [...pageRows.value, ...blockGroups.value.flatMap(group => group.rows)].filter(row => missing.value.has(row.path)).length)
</script>

<template>
  <div v-if="language" class="border-b border-default p-3">
    <UButton
      icon="i-lucide-languages"
      color="neutral"
      variant="outline"
      block
      :label="t('pages.editor.textView.open')"
      @click="open = true"
    />
  </div>
  <USlideover
    v-model:open="open"
    :title="t('pages.editor.textView.title', { language })"
    :description="t('pages.editor.textView.description', { count: untranslated })"
    :ui="{ content: 'max-w-3xl' }"
  >
    <template #body>
      <div class="flex flex-col gap-6">
        <section v-for="group in [{ id: 'page', label: t('pages.editor.textView.page'), rows: pageRows }, ...blockGroups]" :key="group.id" class="flex flex-col gap-3">
          <h3 class="text-sm font-semibold text-highlighted">
            {{ group.label }}
          </h3>
          <div v-for="row in group.rows" :key="row.key" class="grid gap-2 sm:grid-cols-2">
            <div class="text-sm">
              <p class="text-xs text-muted">
                {{ row.label }}
              </p>
              <p class="whitespace-pre-wrap">
                {{ row.original || '—' }}
              </p>
            </div>
            <UFormField :label="row.label" :hint="missing.has(row.path) ? t('pages.editor.textView.untranslated') : undefined" :ui="{ label: 'sr-only' }">
              <UTextarea
                v-if="row.long"
                :model-value="row.value"
                :rows="3"
                class="w-full"
                @update:model-value="row.set(String($event))"
              />
              <UInput
                v-else
                :model-value="row.value"
                class="w-full"
                @update:model-value="row.set(String($event))"
              />
            </UFormField>
          </div>
        </section>
      </div>
    </template>
  </USlideover>
</template>

<script setup lang="ts">
import { pagesCollection } from '../../../../entries/shared'
import type { PreviewLink } from '../../../../preview/shared'
import type { PageWithDraft } from '../../../shared/pages'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'collections.pages.read' })

/**
 * Visual page editor: outline (left), live preview (center), inspector (right).
 * State lives in `provideEditor()`; child components use `useEditor()`. The preview follows unsaved changes
 * through the bridge (`useEditorPreview`).
 */
const route = useRoute()
const pageId = computed(() => String(route.params.id))

const editor = provideEditor()
const { byType, load: loadDefinitions } = useBlockDefinitions()
const toast = useToast()
const { t } = useI18n()

const historyOpen = ref(false)
const previewSrc = ref<string | null>(null)
const siteOrigin = ref('')
const preview = useTemplateRef('preview')

useSeoMeta({ title: () => editor.state.value.page?.title ?? t('pages.editor.seoTitle') })

/** A preview link of the draft in the language being edited. */
async function previewLink(): Promise<PreviewLink> {
  const locale = editor.state.value.language
  return $fetch<PreviewLink>(`/api/pages/${pageId.value}/preview`, { method: 'POST', body: locale ? { locale } : {} })
}

/** Without a Preview address there is nothing to preview on (decision 0047). */
const { data: siteSettings } = await useFetch<{ previewUrl: string | null }>('/api/settings/public', { default: () => ({ previewUrl: null }) })
const hasPreview = computed(() => !!siteSettings.value.previewUrl)

function refreshPreview() {
  if (!hasPreview.value) return
  previewLink().then((link) => {
    siteOrigin.value = new URL(link.url).origin
    previewSrc.value = link.url
    renewBefore(link)
  }, () => {})
}

// The link's token lasts 10 minutes. A minute before it expires the preview gets a new one over the bridge, so live
// updates keep working without reloading the preview (known issue 1.12).
let renewal: ReturnType<typeof setTimeout> | undefined
function renewBefore(link: PreviewLink) {
  clearTimeout(renewal)
  const delay = Math.max(new Date(link.expiresAt).getTime() - Date.now() - 60_000, 30_000)
  renewal = setTimeout(() => {
    previewLink().then((next) => {
      const token = new URL(next.url).searchParams.get('token')
      if (token) preview.value?.send({ type: 'token', token })
      renewBefore(next)
    }, () => renewBefore({ ...link, expiresAt: new Date(Date.now() + 90_000).toISOString() }))
  }, delay)
}
onBeforeUnmount(() => clearTimeout(renewal))

async function load() {
  let page: PageWithDraft
  try {
    ;[page] = await Promise.all([$fetch<PageWithDraft>(`/api/pages/${pageId.value}`), loadDefinitions()])
  } catch (error) {
    throw createError({ statusCode: apiErrorOf(error)?.code === 'NOT_FOUND' ? 404 : 500, statusMessage: apiErrorMessage(error) })
  }
  editor.load(page)
  // The preview is a convenience: the editor works without it (no draft yet, site unreachable).
  refreshPreview()
}
await load()
useEditorPreview(editor, preview, siteOrigin)
// Another language: the preview shows the draft in that language.
watch(() => editor.state.value.language, refreshPreview)

/** Saves pending changes, then publishes the latest version. Validation problems select the block they are in. */
async function publish() {
  if (editor.state.value.dirty && !(await editor.save())) {
    toast.add({ title: t('pages.editor.publishFailed'), description: t('pages.editor.saveFirst'), color: 'error' })
    return
  }
  try {
    await $fetch(`/api/pages/${pageId.value}/publish`, { method: 'POST', body: {} })
    await editor.reload()
    toast.add({ title: t('pages.editor.published'), description: t('pages.editor.siteWillRebuild'), color: 'success' })
  } catch (error) {
    const api = apiErrorOf(error)
    if (api?.issues?.length) {
      editor.state.value.issues = [...api.issues]
      // `content.2.children.0.props.headline` → the block at [2, 0].
      const blockPath = /^content\.((?:\d+\.children\.)*\d+)\./.exec(api.issues[0]!.path)?.[1]
      if (blockPath) {
        const indices = blockPath.split('.children.').map(Number)
        let nodes = editor.state.value.tree
        let id: string | null = null
        for (const index of indices) {
          id = nodes[index]?.id ?? null
          nodes = nodes[index]?.children ?? []
        }
        if (id) editor.select(id)
      }
    }
    toast.add({
      title: t('pages.editor.publishFailed'),
      description: api?.issues?.map(issue => issue.message).join(' ') || apiErrorMessage(error),
      color: 'error'
    })
  }
}

/** Saves pending changes, then opens a fresh preview link in a new tab. */
async function openPreview() {
  if (editor.state.value.dirty) await editor.save()
  try {
    window.open((await previewLink()).url, '_blank', 'noopener')
  } catch (error) {
    toast.add({ title: t('pages.editor.previewFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function onRestored() {
  await editor.reload()
}

/** Before a restore: what autosave has not sent yet is saved first, so it is in the history, not lost. */
async function saveBeforeRestore(): Promise<boolean> {
  if (editor.state.value.dirty) await editor.save()
  return true
}
</script>

<template>
  <UDashboardPanel
    id="editor-outline"
    :default-size="18"
    :min-size="14"
    :max-size="28"
    resizable
  >
    <template #header>
      <!-- min-w-0 lets a long title give way to the language select instead of the other way round. -->
      <UDashboardNavbar :title="t('pages.editor.outline')" :ui="{ title: 'min-w-0' }">
        <template #leading>
          <UButton
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="ghost"
            to="/pages"
            :aria-label="t('pages.backToPages')"
          />
        </template>
        <template #right>
          <EditorLanguageSelect />
        </template>
      </UDashboardNavbar>
    </template>
    <template #body>
      <!-- The preview and the inspector are panels beside the outline: below lg there is no room for them. -->
      <UAlert
        class="mb-3 shrink-0 lg:hidden"
        color="neutral"
        variant="subtle"
        icon="i-lucide-monitor"
        :title="t('pages.editor.narrow.title')"
        :description="t('pages.editor.narrow.description')"
      />
      <VisualOutline :definitions="byType" />
    </template>
  </UDashboardPanel>

  <UDashboardPanel :id="`editor-preview-${pageId}`" :ui="{ body: 'p-0 sm:p-0' }">
    <template #header>
      <VisualToolbar
        :title="editor.state.value.page?.title ?? t('pages.editor.pageFallback')"
        :has-unpublished-changes="editor.state.value.page?.hasUnpublishedChanges ?? false"
        :page-id="pageId"
        @preview="openPreview"
        @publish="publish"
        @history="historyOpen = true"
      />
    </template>
    <template #body>
      <VisualPreview
        v-if="hasPreview"
        ref="preview"
        :src="previewSrc"
        :site-origin="siteOrigin"
      />
      <UEmpty
        v-else
        icon="i-lucide-monitor-off"
        :title="t('pages.editor.noPreview.title')"
        :description="t('pages.editor.noPreview.description')"
        class="m-6"
        data-testid="editor-no-preview"
      />
      <EditorVersionHistory
        v-model:open="historyOpen"
        :page-id="pageId"
        :published-version-id="editor.state.value.page?.publishedVersionId ?? null"
        :base-version-id="editor.state.value.baseVersionId"
        :language="editor.state.value.language"
        :fields="pagesCollection.fields"
        :before-restore="saveBeforeRestore"
        @restored="onRestored"
      />
    </template>
  </UDashboardPanel>

  <UDashboardPanel
    id="editor-inspector"
    :default-size="26"
    :min-size="20"
    :max-size="40"
    resizable
  >
    <template #header>
      <UDashboardNavbar :title="t('pages.editor.inspector')" />
    </template>
    <template #body>
      <EditorTextView />
      <VisualInspector :definitions="byType" :page="editor.state.value.page" />
    </template>
  </UDashboardPanel>
</template>

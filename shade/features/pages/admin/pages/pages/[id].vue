<script setup lang="ts">
/**
 * Visual page editor: outline (left), live preview (center), inspector (right).
 * State lives in `provideEditor()`; child components use `useEditor()`.
 */
const route = useRoute()
const pageId = computed(() => String(route.params.id))

const editor = provideEditor()
const { byType } = useBlockDefinitions()

const historyOpen = ref(false)
const previewSrc = ref<string | null>(null)
const siteOrigin = ref('')

const { t } = useI18n()

useSeoMeta({ title: () => editor.state.value.page?.title ?? t('pages.editor.seoTitle') })

// TODO(05-visual-editor):
// - Load in parallel: GET /api/pages/:id → editor.load(page); useBlockDefinitions().load();
//   POST /api/pages/:id/preview → previewSrc; siteOrigin = new URL(link.url).origin.
// - After a version restore (history slide-over), reload the page into the editor.

async function publish() {
  // TODO(05-visual-editor): await editor.save() when dirty; POST /api/pages/:id/publish; show 422 issues
  // (e.g. images without alt text) with links that select the offending block.
}

async function openPreview() {
  // TODO(05-visual-editor): save if dirty, then open a fresh preview link in a new tab.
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
      <UDashboardNavbar :title="t('pages.editor.outline')">
        <template #leading>
          <UButton
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="ghost"
            to="/pages"
            :aria-label="t('pages.backToPages')"
          />
        </template>
      </UDashboardNavbar>
    </template>
    <template #body>
      <VisualOutline :definitions="byType" />
    </template>
  </UDashboardPanel>

  <UDashboardPanel :id="`editor-preview-${pageId}`" :ui="{ body: 'p-0 sm:p-0' }">
    <template #header>
      <VisualToolbar
        :title="editor.state.value.page?.title ?? t('pages.editor.pageFallback')"
        :has-unpublished-changes="editor.state.value.page?.hasUnpublishedChanges ?? false"
        @preview="openPreview"
        @publish="publish"
        @history="historyOpen = true"
      />
    </template>
    <template #body>
      <VisualPreview :src="previewSrc" :site-origin="siteOrigin" />
      <EditorVersionHistory
        v-model:open="historyOpen"
        :page-id="pageId"
        :published-version-id="editor.state.value.page?.publishedVersionId ?? null"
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
      <VisualInspector :definitions="byType" :page="editor.state.value.page" />
    </template>
  </UDashboardPanel>
</template>

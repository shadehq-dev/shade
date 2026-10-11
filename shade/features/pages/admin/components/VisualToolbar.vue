<script setup lang="ts">
import type { AutosaveStatus } from '../composables/useEditor'

/** Top bar of the visual editor: history, autosave state, page actions. */
defineProps<{
  title: string
  hasUnpublishedChanges: boolean
}>()

const emit = defineEmits<{
  preview: []
  publish: []
  history: []
}>()

const editor = useEditor()
const can = useCan()
const { languages, load: loadLanguages, nameOf } = useLanguages()
await loadLanguages().catch(() => null)
/** The site's languages, when it has more than one (decision 0015); hidden ones are marked. */
const languageItems = computed(() => {
  const site = languages.value
  if (!site?.others.length) return []
  return [
    { label: nameOf(site.default), value: site.default },
    ...site.others.map(other => ({ label: other.visible ? nameOf(other.code) : t('entries.edit.hiddenLanguage', { language: nameOf(other.code) }), value: other.code }))
  ]
})

const { t } = useI18n()

const autosaveLabel = computed<Record<AutosaveStatus, { label: string, class: string, icon: string }>>(() => ({
  idle: { label: t('pages.editor.autosave.idle'), class: 'text-muted', icon: 'i-lucide-circle' },
  pending: { label: t('pages.editor.autosave.pending'), class: 'text-warning', icon: 'i-lucide-circle-dot' },
  saving: { label: t('pages.editor.autosave.saving'), class: 'text-muted', icon: 'i-lucide-loader-circle' },
  saved: { label: t('pages.editor.autosave.saved'), class: 'text-success', icon: 'i-lucide-check' },
  conflict: { label: t('pages.editor.autosave.conflict'), class: 'text-error', icon: 'i-lucide-triangle-alert' },
  error: { label: t('pages.editor.autosave.error'), class: 'text-error', icon: 'i-lucide-circle-alert' }
}))

const autosave = computed(() => autosaveLabel.value[editor.state.value.autosave])

// Someone else saved this page in between: reload their version, overwrite it, or keep a copy of mine.
const conflictOpen = ref(false)
watch(() => editor.state.value.autosave, (status) => {
  if (status === 'conflict') conflictOpen.value = true
})
const toast = useToast()

async function reloadTheirs() {
  await editor.reload()
  conflictOpen.value = false
}
async function overwrite() {
  if (await editor.save({ overwrite: true })) conflictOpen.value = false
}
async function copyMine() {
  await navigator.clipboard.writeText(JSON.stringify(editor.state.value.tree, null, 2))
  toast.add({ title: t('pages.editor.conflict.copied'), color: 'success' })
}
</script>

<template>
  <UDashboardNavbar :title="title">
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
      <USelect
        v-if="languageItems.length"
        :model-value="editor.state.value.language ?? languages?.default"
        :items="languageItems"
        icon="i-lucide-languages"
        :aria-label="t('entries.edit.language')"
        class="w-36"
        @update:model-value="editor.setLanguage($event === languages?.default ? null : String($event))"
      />
      <UTooltip :text="t('pages.editor.toolbar.undo')" :kbds="['meta', 'z']">
        <UButton
          icon="i-lucide-undo-2"
          color="neutral"
          variant="ghost"
          :aria-label="t('pages.editor.toolbar.undo')"
          :disabled="!editor.canUndo.value"
          @click="editor.undo()"
        />
      </UTooltip>
      <UTooltip :text="t('pages.editor.toolbar.redo')" :kbds="['meta', 'shift', 'z']">
        <UButton
          icon="i-lucide-redo-2"
          color="neutral"
          variant="ghost"
          :aria-label="t('pages.editor.toolbar.redo')"
          :disabled="!editor.canRedo.value"
          @click="editor.redo()"
        />
      </UTooltip>

      <component
        :is="editor.state.value.autosave === 'conflict' ? 'button' : 'span'"
        :type="editor.state.value.autosave === 'conflict' ? 'button' : undefined"
        class="flex items-center gap-1.5 px-2 text-sm"
        :class="autosave.class"
        data-testid="autosave-status"
        :title="autosave.label"
        @click="editor.state.value.autosave === 'conflict' && (conflictOpen = true)"
      >
        <UIcon :name="autosave.icon" class="size-4" :class="{ 'animate-spin': editor.state.value.autosave === 'saving' }" />
        <span class="sr-only 2xl:not-sr-only">{{ autosave.label }}</span>
      </component>

      <UBadge
        v-if="hasUnpublishedChanges"
        color="neutral"
        variant="subtle"
        :label="t('pages.editor.toolbar.unpublishedChanges')"
        class="hidden 2xl:inline-flex"
      />
      <UButton
        icon="i-lucide-history"
        color="neutral"
        variant="ghost"
        :aria-label="t('pages.editor.toolbar.history')"
        @click="emit('history')"
      />
      <UTooltip :text="t('pages.editor.toolbar.preview')">
        <UButton
          icon="i-lucide-external-link"
          color="neutral"
          variant="ghost"
          :aria-label="t('pages.editor.toolbar.preview')"
          @click="emit('preview')"
        />
      </UTooltip>
      <UButton
        v-if="can('pages.publish')"
        :label="t('pages.editor.toolbar.publish')"
        icon="i-lucide-upload"
        @click="emit('publish')"
      />
    </template>
  </UDashboardNavbar>

  <UModal v-model:open="conflictOpen" :title="t('pages.editor.conflict.title')" :description="t('pages.editor.conflict.description')">
    <template #footer>
      <div class="flex w-full flex-wrap justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          icon="i-lucide-clipboard-copy"
          :label="t('pages.editor.conflict.copy')"
          @click="copyMine"
        />
        <UButton
          color="neutral"
          variant="outline"
          :label="t('pages.editor.conflict.reload')"
          @click="reloadTheirs"
        />
        <UButton color="error" :label="t('pages.editor.conflict.overwrite')" @click="overwrite" />
      </div>
    </template>
  </UModal>
</template>

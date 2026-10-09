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

// TODO(05-visual-editor): clicking the "conflict" status opens a modal (reload / overwrite / copy JSON).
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

      <span class="flex items-center gap-1.5 px-2 text-sm" :class="autosave.class">
        <UIcon :name="autosave.icon" class="size-4" />
        <span class="hidden md:inline">{{ autosave.label }}</span>
      </span>

      <UBadge
        v-if="hasUnpublishedChanges"
        color="neutral"
        variant="subtle"
        :label="t('pages.editor.toolbar.unpublishedChanges')"
        class="hidden lg:inline-flex"
      />
      <UButton
        icon="i-lucide-history"
        color="neutral"
        variant="ghost"
        :aria-label="t('pages.editor.toolbar.history')"
        @click="emit('history')"
      />
      <UButton
        icon="i-lucide-external-link"
        color="neutral"
        variant="outline"
        :label="t('pages.editor.toolbar.preview')"
        @click="emit('preview')"
      />
      <UButton
        v-if="can('pages.publish')"
        :label="t('pages.editor.toolbar.publish')"
        icon="i-lucide-upload"
        @click="emit('publish')"
      />
    </template>
  </UDashboardNavbar>
</template>

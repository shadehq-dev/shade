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

const autosaveLabel: Record<AutosaveStatus, { label: string, class: string, icon: string }> = {
  idle: { label: 'No changes', class: 'text-muted', icon: 'i-lucide-circle' },
  pending: { label: 'Unsaved changes', class: 'text-warning', icon: 'i-lucide-circle-dot' },
  saving: { label: 'Saving…', class: 'text-muted', icon: 'i-lucide-loader-circle' },
  saved: { label: 'Saved', class: 'text-success', icon: 'i-lucide-check' },
  conflict: { label: 'Changed elsewhere', class: 'text-error', icon: 'i-lucide-triangle-alert' },
  error: { label: 'Save failed', class: 'text-error', icon: 'i-lucide-circle-alert' }
}

const autosave = computed(() => autosaveLabel[editor.state.value.autosave])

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
        aria-label="Back to pages"
      />
    </template>

    <template #right>
      <UTooltip text="Undo" :kbds="['meta', 'z']">
        <UButton
          icon="i-lucide-undo-2"
          color="neutral"
          variant="ghost"
          aria-label="Undo"
          :disabled="!editor.canUndo.value"
          @click="editor.undo()"
        />
      </UTooltip>
      <UTooltip text="Redo" :kbds="['meta', 'shift', 'z']">
        <UButton
          icon="i-lucide-redo-2"
          color="neutral"
          variant="ghost"
          aria-label="Redo"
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
        label="Unpublished changes"
        class="hidden lg:inline-flex"
      />
      <UButton
        icon="i-lucide-history"
        color="neutral"
        variant="ghost"
        aria-label="History"
        @click="emit('history')"
      />
      <UButton
        icon="i-lucide-external-link"
        color="neutral"
        variant="outline"
        label="Preview"
        @click="emit('preview')"
      />
      <UButton
        v-if="can('pages.publish')"
        label="Publish"
        icon="i-lucide-upload"
        @click="emit('publish')"
      />
    </template>
  </UDashboardNavbar>
</template>

<script setup lang="ts">
import type { DashboardModule, PluginWidgetSize } from '@shadestack/core/schema'
import type { DashboardModuleDefinition } from '~/composables/useDashboardModules'

/**
 * Customize (decision 0009 point 22.6, step D2): the layout being arranged. Add a module from the list (name and what it
 * shows), remove one, move it (dragging, or Move up and Move down by keyboard), choose its size among those it allows,
 * and fill in its settings. The draft is the parent's (`v-model`); saving is the parent's too.
 */
const draft = defineModel<DashboardModule[]>({ required: true })
const props = defineProps<{ modules: DashboardModuleDefinition[], byId: Map<string, DashboardModuleDefinition> }>()
const { t, te } = useI18n()
const label = (text: string | undefined) => (text ? (te(text) ? t(text) : text) : '')
const MAX = 24

const sizeLabel = (size: PluginWidgetSize) => t(`app.dashboard.customize.sizes.${size}`)
const addable = computed(() => props.modules.filter(module => !draft.value.some(entry => entry.module === module.id)))
const adding = ref(false)

function add(module: DashboardModuleDefinition) {
  if (draft.value.length >= MAX) return
  draft.value = [...draft.value, { module: module.id, size: module.size }]
  adding.value = false
}
function remove(index: number) {
  draft.value = draft.value.filter((_, at) => at !== index)
}
function move(index: number, by: -1 | 1) {
  const to = index + by
  if (to < 0 || to >= draft.value.length) return
  const next = [...draft.value]
  const [item] = next.splice(index, 1)
  next.splice(to, 0, item!)
  draft.value = next
}
function resize(index: number, size: PluginWidgetSize) {
  draft.value = draft.value.map((entry, at) => (at === index ? { ...entry, size } : entry))
}

// Dragging a module onto another puts it in that one's place.
const dragging = ref<number | null>(null)
function drop(index: number) {
  if (dragging.value === null || dragging.value === index) return
  const next = [...draft.value]
  const [item] = next.splice(dragging.value, 1)
  next.splice(index, 0, item!)
  draft.value = next
  dragging.value = null
}

// A module's settings, in a modal.
const editing = ref<number | null>(null)
const editingDefinition = computed(() => (editing.value === null ? null : props.byId.get(draft.value[editing.value]!.module) ?? null))
const values = ref<Record<string, unknown>>({})
function openSettings(index: number) {
  editing.value = index
  // Each field's default first, then what the module has.
  const fields = props.byId.get(draft.value[index]!.module)?.settings ?? []
  const defaults = Object.fromEntries(fields.filter(field => field.defaultValue !== undefined).map(field => [field.name, field.defaultValue]))
  values.value = { ...defaults, ...structuredClone(toRaw(draft.value[index]!.settings ?? {})) }
}
function applySettings() {
  if (editing.value === null) return
  const index = editing.value
  draft.value = draft.value.map((entry, at) => (at === index ? { ...entry, settings: values.value } : entry))
  editing.value = null
}
</script>

<template>
  <div class="flex flex-col gap-4" data-testid="dashboard-editor">
    <ol class="flex flex-col gap-2">
      <li
        v-for="(entry, index) in draft"
        :key="entry.module"
        class="flex flex-wrap items-center gap-2 rounded-md border border-default p-2"
        :class="dragging === index ? 'opacity-50' : ''"
        draggable="true"
        :data-testid="`editor-module-${entry.module.replace(':', '-')}`"
        @dragstart="dragging = index"
        @dragend="dragging = null"
        @dragover.prevent
        @drop.prevent="drop(index)"
      >
        <UIcon name="i-lucide-grip-vertical" class="size-4 cursor-grab text-muted" aria-hidden="true" />
        <span class="min-w-0 flex-1 truncate font-medium">{{ label(byId.get(entry.module)?.label) || entry.module }}</span>
        <USelect
          v-if="byId.get(entry.module)"
          :model-value="entry.size"
          :items="byId.get(entry.module)!.sizes.map(size => ({ label: sizeLabel(size), value: size }))"
          :aria-label="t('app.dashboard.customize.size', { name: label(byId.get(entry.module)!.label) })"
          class="w-32"
          @update:model-value="resize(index, $event as PluginWidgetSize)"
        />
        <UButton
          v-if="byId.get(entry.module)?.settings.length"
          color="neutral"
          variant="ghost"
          icon="i-lucide-sliders-horizontal"
          :aria-label="t('app.dashboard.customize.settings', { name: label(byId.get(entry.module)!.label) })"
          :title="t('app.dashboard.customize.settings', { name: label(byId.get(entry.module)!.label) })"
          @click="openSettings(index)"
        />
        <UButton
          color="neutral"
          variant="ghost"
          icon="i-lucide-arrow-up"
          :disabled="index === 0"
          :aria-label="t('app.dashboard.customize.moveUp', { name: label(byId.get(entry.module)?.label) || entry.module })"
          :title="t('app.dashboard.customize.moveUp', { name: label(byId.get(entry.module)?.label) || entry.module })"
          @click="move(index, -1)"
        />
        <UButton
          color="neutral"
          variant="ghost"
          icon="i-lucide-arrow-down"
          :disabled="index === draft.length - 1"
          :aria-label="t('app.dashboard.customize.moveDown', { name: label(byId.get(entry.module)?.label) || entry.module })"
          :title="t('app.dashboard.customize.moveDown', { name: label(byId.get(entry.module)?.label) || entry.module })"
          @click="move(index, 1)"
        />
        <UButton
          color="neutral"
          variant="ghost"
          icon="i-lucide-x"
          :aria-label="t('app.dashboard.customize.remove', { name: label(byId.get(entry.module)?.label) || entry.module })"
          :title="t('app.dashboard.customize.remove', { name: label(byId.get(entry.module)?.label) || entry.module })"
          @click="remove(index)"
        />
      </li>
    </ol>
    <p v-if="!draft.length" class="text-sm text-muted">
      {{ t('app.dashboard.customize.empty') }}
    </p>
    <div>
      <UButton
        icon="i-lucide-plus"
        color="neutral"
        variant="outline"
        :label="t('app.dashboard.customize.add')"
        :disabled="!addable.length || draft.length >= MAX"
        @click="adding = true"
      />
    </div>

    <UModal v-model:open="adding" :title="t('app.dashboard.customize.addTitle')">
      <template #body>
        <ul class="flex flex-col gap-2" data-testid="dashboard-add-list">
          <li v-for="module in addable" :key="module.id">
            <button
              type="button"
              class="w-full rounded-md border border-default p-3 text-start hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary"
              @click="add(module)"
            >
              <span class="block font-medium text-highlighted">{{ label(module.label) }}</span>
              <span v-if="module.description" class="block text-sm text-muted">{{ label(module.description) }}</span>
            </button>
          </li>
        </ul>
      </template>
    </UModal>

    <UModal
      :open="editing !== null"
      :title="t('app.dashboard.customize.settingsTitle', { name: label(editingDefinition?.label) })"
      @update:open="value => { if (!value) editing = null }"
    >
      <template #body>
        <form class="flex flex-col gap-4" @submit.prevent="applySettings">
          <FieldRenderer
            v-for="field in editingDefinition?.settings ?? []"
            :key="field.name"
            :field="field"
            :model-value="values[field.name]"
            @update:model-value="values = { ...values, [field.name]: $event }"
          />
          <div class="flex justify-end">
            <UButton type="submit" :label="t('app.dashboard.customize.apply')" />
          </div>
        </form>
      </template>
    </UModal>
  </div>
</template>

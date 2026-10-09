<script setup lang="ts">
import { canContain, type BlockCategory, type SerializedBlockDefinition } from '../../../../blocks'

/**
 * Modal listing insertable block types, grouped by category, with search.
 * - Only types the nesting rules allow at the insertion point (`canContain`, the server's rules), so internal
 *   types like `column` never show at the top level.
 * - Search matches label, description and type; Enter picks the first match.
 */
const props = defineProps<{
  definitions: Map<string, SerializedBlockDefinition>
  /** Type of the container being inserted into; `null` for the top level. */
  parentType: string | null
  /** Types above the insertion point, outermost first (for rules like "no columns in columns"). */
  ancestors?: readonly string[]
}>()

const open = defineModel<boolean>('open', { default: false })

const emit = defineEmits<{
  pick: [type: string]
}>()

const { t } = useI18n()

const categoryLabels = computed<Record<BlockCategory, string>>(() => ({
  hero: t('pages.editor.picker.categories.hero'),
  content: t('pages.editor.picker.categories.content'),
  marketing: t('pages.editor.picker.categories.marketing'),
  media: t('pages.editor.picker.categories.media'),
  layout: t('pages.editor.picker.categories.layout'),
  form: t('pages.editor.picker.categories.form')
}))

const search = ref('')

watch(open, (value) => {
  if (value) search.value = ''
})

const allowed = computed(() => [...props.definitions.values()].filter(definition => canContain(props.parentType, definition.type, props.ancestors ?? [])))
const matches = computed(() => {
  const query = search.value.trim().toLowerCase()
  if (!query) return allowed.value
  return allowed.value.filter(definition => [definition.label, definition.description ?? '', definition.type].some(text => text.toLowerCase().includes(query)))
})

const groups = computed(() => {
  const byCategory = new Map<BlockCategory, SerializedBlockDefinition[]>()
  for (const definition of matches.value) {
    const list = byCategory.get(definition.category) ?? []
    list.push(definition)
    byCategory.set(definition.category, list)
  }
  return [...byCategory].map(([category, items]) => ({ category, label: categoryLabels.value[category], items }))
})

function pick(type: string) {
  emit('pick', type)
  open.value = false
}
</script>

<template>
  <UModal v-model:open="open" :title="t('pages.editor.picker.title')" :ui="{ content: 'max-w-3xl' }">
    <template #body>
      <UInput
        v-model="search"
        icon="i-lucide-search"
        :placeholder="t('pages.editor.picker.searchPlaceholder')"
        class="mb-4 w-full"
        autofocus
        @keydown.enter.prevent="matches[0] && pick(matches[0].type)"
      />
      <p v-if="!matches.length" class="text-sm text-muted">
        {{ t('pages.editor.picker.noMatches') }}
      </p>
      <div v-for="group in groups" :key="group.category" class="mb-4">
        <p class="mb-2 text-xs font-medium tracking-wide text-muted uppercase">
          {{ group.label }}
        </p>
        <div class="grid gap-2 sm:grid-cols-2 md:grid-cols-3">
          <button
            v-for="definition in group.items"
            :key="definition.type"
            type="button"
            class="flex items-start gap-3 rounded-md p-3 text-left ring ring-default hover:bg-elevated hover:ring-primary"
            @click="pick(definition.type)"
          >
            <UIcon :name="definition.icon" class="mt-0.5 size-5 shrink-0 text-primary" />
            <span>
              <span class="block font-medium">{{ definition.label }}</span>
              <span v-if="definition.description" class="block text-sm text-muted">{{ definition.description }}</span>
            </span>
          </button>
        </div>
      </div>
    </template>
  </UModal>
</template>
